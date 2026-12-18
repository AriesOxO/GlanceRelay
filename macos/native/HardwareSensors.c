#include "SensorsBridge.h"
#include <IOKit/IOKitLib.h>
#include <math.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/sysctl.h>

// ABI and sensor naming references: macmon (MIT), see THIRD_PARTY_NOTICES.md.
#define SENSOR_LIMIT 256
#define FAN_LIMIT 16
#define STATE_LIMIT 64
extern CFTypeRef IOHIDEventSystemClientCreate(CFAllocatorRef);
extern void IOHIDEventSystemClientSetMatching(CFTypeRef, CFDictionaryRef);
extern CFArrayRef IOHIDEventSystemClientCopyServices(CFTypeRef);
extern CFTypeRef IOHIDServiceClientCopyProperty(CFTypeRef, CFStringRef);
extern CFTypeRef IOHIDServiceClientCopyEvent(CFTypeRef, int64_t, int32_t, int64_t);
extern double IOHIDEventGetFloatValue(CFTypeRef, int64_t);
struct GRHardware {
    uint32_t smc;
    char cpuKeys[SENSOR_LIMIT][5], gpuKeys[SENSOR_LIMIT][5], fanKeys[FAN_LIMIT][5];
    int cpuCount, gpuCount, fanCount;
    double fanRPM[FAN_LIMIT];
    void *subscription;
    CFDictionaryRef channels, previous;
    double frequencies[3][STATE_LIMIT];
    int frequencyCount[3];
    CFTypeRef hid;
    CFArrayRef hidServices;
};
static const void *get(CFDictionaryRef dictionary, const char *name) {
    if (!dictionary) return NULL;
    CFStringRef key = CFStringCreateWithCString(NULL, name, kCFStringEncodingUTF8);
    const void *value = CFDictionaryGetValue(dictionary, key);
    CFRelease(key); return value;
}
static void text(CFStringRef value, char *buffer, size_t size) {
    buffer[0] = 0;
    if (value) CFStringGetCString(value, buffer, size, kCFStringEncodingUTF8);
}
static double number(CFDictionaryRef dictionary, const char *name) {
    CFNumberRef value = get(dictionary, name); double result = NAN;
    if (value && CFGetTypeID(value) == CFNumberGetTypeID()) CFNumberGetValue(value, kCFNumberDoubleType, &result);
    return result;
}
static double temperature(GRHardware *h, char keys[][5], int count) {
    double sum = 0; int valid = 0;
    for (int i = 0; i < count; i++) {
        double value;
        if (GRSMCRead(h->smc, keys[i], &value) && value > 10 && value < 125) { sum += value; valid++; }
    }
    return valid ? sum / valid : NAN;
}
static double smcPower(GRHardware *h, const char **keys, int count) {
    for (int i = 0; i < count; i++) { double value;
        if (GRSMCRead(h->smc, keys[i], &value) && value > 0 && value < 1000) return value;
    }
    return NAN;
}
static void table(GRHardware *h, CFDictionaryRef properties, const char *key, int tier, int skipOff) {
    CFDataRef data = get(properties, key);
    if (!data || CFGetTypeID(data) != CFDataGetTypeID() || CFDataGetLength(data) % 8) return;
    const UInt8 *bytes = CFDataGetBytePtr(data);
    int count = (int)CFDataGetLength(data) / 8;
    if (count <= skipOff || count - skipOff > STATE_LIMIT) return;
    // Device tables use either Hz or kHz. Validate the entire table before publishing.
    uint32_t maximum = 0;
    for (int i = skipOff; i < count; i++) { uint32_t f; memcpy(&f, bytes + i * 8, 4); if (f > maximum) maximum = f; }
    double scale = maximum > 100000000 ? 1000000 : 1000;
    for (int i = skipOff; i < count; i++) {
        uint32_t f; memcpy(&f, bytes + i * 8, 4);
        double mhz = f / scale;
        if (mhz < 100 || mhz > 10000) return;
        h->frequencies[tier][i - skipOff] = mhz;
    }
    h->frequencyCount[tier] = count - skipOff;
}
GRHardware *GRHardwareOpen(void) {
    GRHardware *h = calloc(1, sizeof(*h));
    if (!h) return NULL;
    h->hid = IOHIDEventSystemClientCreate(NULL);
    if (h->hid) {
        int page = 0xff00, usage = 5;
        CFNumberRef p = CFNumberCreate(NULL,kCFNumberIntType,&page), u = CFNumberCreate(NULL,kCFNumberIntType,&usage);
        const void *keys[] = {CFSTR("PrimaryUsagePage"),CFSTR("PrimaryUsage")}, *values[] = {p,u};
        CFDictionaryRef match = CFDictionaryCreate(NULL,keys,values,2,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
        IOHIDEventSystemClientSetMatching(h->hid,match);
        h->hidServices = IOHIDEventSystemClientCopyServices(h->hid);
        CFRelease(match); CFRelease(p); CFRelease(u);
    }
    h->smc = GRSMCOpen();
    double count = 0;
    if (GRSMCRead(h->smc, "#KEY", &count) && count > 0 && count < 20000) {
        for (uint32_t i = 0; i < (uint32_t)count; i++) {
            char key[5]; if (!GRSMCKeyAtIndex(h->smc, i, key)) continue;
            if ((!strncmp(key, "Tp", 2) || !strncmp(key, "Te", 2)
                 || (!strncmp(key, "Ts", 2) && key[3] != 'P') || !strncmp(key, "TC", 2)) && h->cpuCount < SENSOR_LIMIT)
                memcpy(h->cpuKeys[h->cpuCount++], key, 5);
            if ((!strncmp(key, "Tg", 2) || !strncmp(key, "TG", 2)) && h->gpuCount < SENSOR_LIMIT)
                memcpy(h->gpuKeys[h->gpuCount++], key, 5);
            if (key[0] == 'F' && key[1] >= '0' && key[1] <= '9' && !strcmp(key + 2, "Ac") && h->fanCount < FAN_LIMIT)
                memcpy(h->fanKeys[h->fanCount++], key, 5);
        }
    }
    // Enumeration can be restricted on Intel systems; probe documented read-only keys.
    if (!h->cpuCount) {
        const char *keys[] = {"TC0P", "TC0D", "TC0E", "TC0F"};
        for (int i = 0; i < 4; i++) memcpy(h->cpuKeys[h->cpuCount++], keys[i], 5);
    }
    if (!h->gpuCount) { memcpy(h->gpuKeys[h->gpuCount++], "TG0D", 5); memcpy(h->gpuKeys[h->gpuCount++], "TG0P", 5); }
    if (!h->fanCount && GRSMCRead(h->smc, "FNum", &count) && count > 0 && count <= 10) {
        for (int i = 0; i < (int)count; i++) snprintf(h->fanKeys[h->fanCount++], 5, "F%dAc", i);
    }
    io_iterator_t iterator = 0;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("AppleARMIODevice"), &iterator) == KERN_SUCCESS) {
        io_service_t entry;
        while ((entry = IOIteratorNext(iterator))) {
            io_name_t name; IORegistryEntryGetName(entry, name);
            if (!strcmp(name, "pmgr") || !strcmp(name, "pmgr-child")) {
                CFMutableDictionaryRef properties = NULL;
                if (IORegistryEntryCreateCFProperties(entry, &properties, NULL, 0) == KERN_SUCCESS) {
                    table(h, properties, "voltage-states1-sram", 0, 0);
                    table(h, properties, "voltage-states5-sram", 1, 0);
                    // Newer chips describe CPU cluster table indices in acc-clusters.
                    CFDataRef clusters = get(properties, "acc-clusters");
                    if (clusters && CFGetTypeID(clusters) == CFDataGetTypeID()) {
                        int indices[3] = {-1,-1,-1}; const UInt8 *bytes = CFDataGetBytePtr(clusters);
                        for (CFIndex i = 0; i + 8 <= CFDataGetLength(clusters); i += 8)
                            if (bytes[i+1] < 3) indices[bytes[i+1]] = bytes[i];
                        int high = indices[2] >= 0 ? 2 : 1, low = high - 1;
                        for (int tier = 0; tier < 2; tier++) { int index = indices[tier ? high : low];
                            if (index >= 0) { char key[64]; snprintf(key,sizeof(key),"voltage-states%d-sram",index); table(h,properties,key,tier,0); }
                        }
                    }
                    table(h, properties, "voltage-states9", 2, 1);
                    CFRelease(properties);
                }
            }
            IOObjectRelease(entry);
        }
        IOObjectRelease(iterator);
    }
    CFDictionaryRef channels = GRReportCopyChannels();
    if (channels) { h->channels = GRReportSubscribe(channels, &h->subscription); CFRelease(channels); }
    if (h->subscription && h->channels) h->previous = GRReportCopySamples(h->subscription, h->channels);
    return h;
}
void GRHardwareClose(GRHardware *h) {
    if (!h) return;
    GRSMCClose(h->smc);
    if (h->hidServices) CFRelease(h->hidServices);
    if (h->hid) CFRelease(h->hid);
    if (h->previous) CFRelease(h->previous);
    if (h->channels) CFRelease(h->channels);
    GRReportClose(h->subscription); free(h);
}
static double watts(CFDictionaryRef item, const char *unit, double elapsed) {
    int64_t delta = GRReportInteger(item);
    double scale = !strcmp(unit,"mJ") ? 1000 : !strcmp(unit,"uJ") ? 1000000 : !strcmp(unit,"nJ") ? 1000000000 : 0;
    if (delta < 0 || !scale || elapsed <= 0 || elapsed > 10) return NAN;
    double value = delta / scale / elapsed;
    return value >= 0 && value < 1000 ? value : NAN;
}
static void residency(GRHardware *h, CFDictionaryRef item, int tier, double *weighted, double *active) {
    double sum = 0, time = 0; int state = 0;
    for (int i = 0; i < GRReportStateCount(item); i++) {
        char name[64]; text(GRReportStateName(item,i),name,sizeof(name));
        if (!strcmp(name,"IDLE") || !strcmp(name,"OFF") || !strcmp(name,"DOWN")) continue;
        int64_t ticks = GRReportResidency(item,i);
        if (ticks < 0 || (state >= h->frequencyCount[tier] && ticks > 0)) return;
        if (state < h->frequencyCount[tier]) { sum += ticks * h->frequencies[tier][state]; time += ticks; }
        state++;
    }
    *weighted += sum; *active += time;
}
GRHardwareSample GRHardwareRead(GRHardware *h, double elapsed) {
    GRHardwareSample result = {NAN,NAN,NAN,NAN,NAN,NAN,NAN,NAN,NAN,NAN,0,0,0,0,0};
    if (!h) return result;
    result.smcAvailable = h->smc != 0;
    result.reportAvailable = h->subscription && h->channels;
    result.cpuTemperature = temperature(h,h->cpuKeys,h->cpuCount);
    result.gpuTemperature = temperature(h,h->gpuKeys,h->gpuCount);
    double cpuTemp = 0, gpuTemp = 0; int cpuTemps = 0, gpuTemps = 0;
    if (h->hidServices) for (CFIndex i = 0; i < CFArrayGetCount(h->hidServices); i++) {
        CFTypeRef service = CFArrayGetValueAtIndex(h->hidServices,i);
        CFTypeRef product = IOHIDServiceClientCopyProperty(service,CFSTR("Product"));
        char name[256] = {0};
        if (product && CFGetTypeID(product) == CFStringGetTypeID()) text(product,name,sizeof(name));
        if (product) CFRelease(product);
        int cpu = !strncmp(name,"pACC",4) || !strncmp(name,"eACC",4), gpu = !strncmp(name,"GPU",3);
        if (!cpu && !gpu) continue;
        CFTypeRef event = IOHIDServiceClientCopyEvent(service,15,0,0);
        if (!event) continue;
        double value = IOHIDEventGetFloatValue(event,15 << 16); CFRelease(event);
        if (value > 10 && value < 125) {
            if (cpu) { cpuTemp += value; cpuTemps++; }
            if (gpu) { gpuTemp += value; gpuTemps++; }
        }
    }
    if (cpuTemps) result.cpuTemperature = cpuTemp / cpuTemps;
    if (gpuTemps) result.gpuTemperature = gpuTemp / gpuTemps;
    result.fanCount = h->fanCount;
    for (int i = 0; i < h->fanCount; i++) { double value;
        h->fanRPM[i] = GRSMCRead(h->smc,h->fanKeys[i],&value) && value >= 0 && value < 30000 ? value : NAN;
    }
    const char *cpuPowerKeys[] = {"PCPC", "PC0C", "PCPR"}, *gpuPowerKeys[] = {"PG0R", "PG0C"};
    result.cpuPower = smcPower(h,cpuPowerKeys,3); result.gpuPower = smcPower(h,gpuPowerKeys,2);
    if (isfinite(result.cpuPower)) result.cpuPowerSource = 1;
    if (isfinite(result.gpuPower)) result.gpuPowerSource = 1;
    io_iterator_t iterator = 0;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOAccelerator"), &iterator) == KERN_SUCCESS) {
        io_service_t entry;
        while ((entry = IOIteratorNext(iterator))) {
            CFDictionaryRef stats = IORegistryEntryCreateCFProperty(entry,CFSTR("PerformanceStatistics"),NULL,0);
            if (stats && CFGetTypeID(stats) == CFDictionaryGetTypeID()) {
                double clock = number(stats,"Core Clock(MHz)"), temp = number(stats,"Temperature(C)"), power = number(stats,"Total Power(W)");
                if (clock > 0 && clock < 10000) result.gpuClock = clock;
                if (!isfinite(result.gpuTemperature) && temp > 10 && temp < 125) result.gpuTemperature = temp;
                if (!isfinite(result.gpuPower) && power > 0 && power < 1000) { result.gpuPower = power; result.gpuPowerSource = 4; }
                double usage = number(stats,"Device Utilization %");
                if (!isfinite(usage)) usage = number(stats,"GPU Activity(%)");
                if (usage >= 0 && usage <= 100 && (!isfinite(result.gpuUsage) || usage > result.gpuUsage)) {
                    result.gpuUsage = usage;
                }
                double used = number(stats,"In use system memory");
                if (!isfinite(used)) used = number(stats,"vramUsedBytes");
                if (used >= 0) result.gpuUsedMemory = used / 1048576;
            }
            if (stats) CFRelease(stats); IOObjectRelease(entry);
        }
        IOObjectRelease(iterator);
    }
    if (!result.reportAvailable) return result;
    CFDictionaryRef current = GRReportCopySamples(h->subscription,h->channels);
    if (!current) return result;
    CFDictionaryRef delta = h->previous ? GRReportCopyDelta(h->previous,current) : NULL;
    if (h->previous) CFRelease(h->previous); h->previous = current;
    if (!delta || elapsed <= 0 || elapsed > 10) { if (delta) CFRelease(delta); return result; }
    CFArrayRef channels = get(delta,"IOReportChannels");
    double weighted[3] = {0}, active[3] = {0}, cpuEnergy = 0, gpuEnergy = NAN, pmpCPU = 0, pmpGPU = NAN;
    int cpuEnergyCount = 0, pmpCount = 0;
    if (channels) for (CFIndex i = 0; i < CFArrayGetCount(channels); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(channels,i);
        char group[128], name[128], unit[64];
        text(GRReportGroup(item),group,sizeof(group)); text(GRReportName(item),name,sizeof(name)); text(GRReportUnit(item),unit,sizeof(unit));
        if (!strcmp(group,"CPU Stats")) {
            int tier = !strncmp(name,"ECPU",4) ? 0 : !strncmp(name,"PCPU",4) ? 1 : -1;
            if (tier >= 0 && h->frequencyCount[tier]) residency(h,item,tier,&weighted[tier],&active[tier]);
        } else if (!strcmp(group,"GPU Stats") && !strcmp(name,"GPUPH")) {
            if (h->frequencyCount[2]) residency(h,item,2,&weighted[2],&active[2]);
            // Utilization does not depend on successfully mapping the frequency table.
            double total = 0, running = 0; int valid = 1;
            for (int j = 0; j < GRReportStateCount(item); j++) {
                int64_t ticks = GRReportResidency(item,j);
                if (ticks < 0) { valid = 0; break; }
                char state[64]; text(GRReportStateName(item,j),state,sizeof(state));
                total += ticks;
                if (strcmp(state,"OFF") && strcmp(state,"IDLE") && strcmp(state,"DOWN")) running += ticks;
            }
            if (valid && total > 0) result.gpuUsage = running / total * 100;
        } else if (!strcmp(group,"PMP")) {
            double value = watts(item,unit,elapsed);
            if (isfinite(value)) {
                if (!strcmp(name,"ECPU") || !strcmp(name,"PCPU")) { pmpCPU += value; pmpCount++; }
                if (!strcmp(name,"GPU")) pmpGPU = value;
            }
        } else if (!strcmp(group,"Energy Model")) {
            double value = watts(item,unit,elapsed);
            if (isfinite(value)) {
                if (strstr(name,"CPU Energy")) { cpuEnergy += value; cpuEnergyCount++; }
                if (!strcmp(name,"GPU Energy")) gpuEnergy = value;
            }
        }
    }
    for (int i = 0; i < 3; i++) if (active[i] > 0) {
        double mhz = weighted[i] / active[i];
        if (i == 0) result.efficiencyClock = mhz;
        if (i == 1) result.performanceClock = mhz;
        if (i == 2) result.gpuClock = mhz;
    }
    if (active[0] + active[1] > 0) result.cpuClock = (weighted[0] + weighted[1]) / (active[0] + active[1]);
    // PMP counters continue updating on macOS 27 where CPU Energy can freeze.
    if (pmpCount == 2 && pmpCPU > 0) { result.cpuPower = pmpCPU; result.cpuPowerSource = 2; }
    if (isfinite(pmpGPU) && pmpGPU > 0) { result.gpuPower = pmpGPU; result.gpuPowerSource = 2; }
    int major = 0;
    char release[64] = {0}; size_t size = sizeof(release); if (!sysctlbyname("kern.osrelease",release,&size,NULL,0)) major = atoi(release);
    // macOS <=26 (Darwin <=25) supports the legacy CPU energy model.
    if (!isfinite(result.cpuPower) && major > 0 && major < 26 && cpuEnergyCount && cpuEnergy > 0) { result.cpuPower = cpuEnergy; result.cpuPowerSource = 3; }
    if (!isfinite(result.gpuPower) && isfinite(gpuEnergy) && gpuEnergy > 0) { result.gpuPower = gpuEnergy; result.gpuPowerSource = 3; }
    CFRelease(delta); return result;
}
double GRHardwareFanRPM(GRHardware *h, int index) { return h && index >= 0 && index < h->fanCount ? h->fanRPM[index] : NAN; }
