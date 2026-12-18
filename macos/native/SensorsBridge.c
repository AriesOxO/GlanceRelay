#include "SensorsBridge.h"
#include <IOKit/IOKitLib.h>
#include <mach/mach.h>
#include <math.h>
#include <string.h>

// Read-only AppleSMC ABI; selectors and wire layout are documented by Stats and macmon.
typedef struct {
    uint32_t key;
    struct { uint8_t major, minor, build, reserved; uint16_t release; } version;
    struct { uint16_t version, length; uint32_t cpu, gpu, memory; } limits;
    struct { uint32_t size, type; uint8_t attributes; } info;
    uint8_t result, status, command;
    uint32_t index;
    uint8_t bytes[32];
} GRSMCData;
_Static_assert(sizeof(GRSMCData) == 80, "AppleSMC request ABI mismatch");

static uint32_t fourcc(const char *text) {
    return ((uint32_t)(uint8_t)text[0] << 24) | ((uint32_t)(uint8_t)text[1] << 16)
        | ((uint32_t)(uint8_t)text[2] << 8) | (uint8_t)text[3];
}
static int smc_call(uint32_t connection, GRSMCData *input, GRSMCData *output) {
    size_t size = sizeof(*output);
    kern_return_t result = IOConnectCallStructMethod(connection, 2, input, sizeof(*input), output, &size);
    return result == KERN_SUCCESS && size == sizeof(*output) && output->result == 0;
}
uint32_t GRSMCOpen(void) {
    io_service_t service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"));
    if (!service) return 0;
    io_connect_t connection = 0;
    kern_return_t result = IOServiceOpen(service, mach_task_self(), 0, &connection);
    IOObjectRelease(service);
    return result == KERN_SUCCESS ? connection : 0;
}
void GRSMCClose(uint32_t connection) { if (connection) IOServiceClose(connection); }
int GRSMCRead(uint32_t connection, const char *key, double *value) {
    if (!connection || !key || strlen(key) != 4 || !value) return 0;
    GRSMCData input = {0}, output = {0};
    input.key = fourcc(key); input.command = 9;
    if (!smc_call(connection, &input, &output) || output.info.size == 0 || output.info.size > 32) return 0;
    uint32_t type = output.info.type, size = output.info.size;
    input.info.size = size; input.command = 5;
    memset(&output, 0, sizeof(output));
    if (!smc_call(connection, &input, &output)) return 0;
    uint8_t *b = output.bytes;
    if (type == fourcc("flt ") && size == 4) { float result; memcpy(&result, b, 4); *value = result; }
    else if (type == fourcc("ui8 ") && size >= 1) *value = b[0];
    else if (type == fourcc("ui16") && size >= 2) *value = ((uint16_t)b[0] << 8) | b[1];
    else if (type == fourcc("ui32") && size >= 4) *value = ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
    else if (size == 2 && ((type >> 16) == 0x7370 || (type >> 16) == 0x6670)) {
        unsigned digit = type & 0xff;
        int fraction = digit >= '0' && digit <= '9' ? digit - '0' : digit >= 'a' && digit <= 'f' ? digit - 'a' + 10 : -1;
        if (fraction < 0) return 0;
        uint16_t bits = ((uint16_t)b[0] << 8) | b[1];
        *value = ((type >> 16) == 0x7370 ? (double)(int16_t)bits : (double)bits) / (1u << fraction);
    } else return 0;
    return isfinite(*value);
}
int GRSMCKeyAtIndex(uint32_t connection, uint32_t index, char *key) {
    GRSMCData input = {0}, output = {0};
    input.command = 8; input.index = index;
    if (!smc_call(connection, &input, &output)) return 0;
    for (int i = 0; i < 4; i++) key[i] = (char)(output.key >> (24 - i * 8));
    key[4] = 0;
    return 1;
}

// IOReport is supplied by macOS. These declarations describe its read-only ABI.
extern CFDictionaryRef IOReportCopyAllChannels(uint64_t, uint64_t);
extern void *IOReportCreateSubscription(void *, CFMutableDictionaryRef, CFMutableDictionaryRef *, uint64_t, CFTypeRef);
extern CFDictionaryRef IOReportCreateSamples(void *, CFMutableDictionaryRef, CFTypeRef);
extern CFDictionaryRef IOReportCreateSamplesDelta(CFDictionaryRef, CFDictionaryRef, CFTypeRef);
extern CFStringRef IOReportChannelGetGroup(CFDictionaryRef);
extern CFStringRef IOReportChannelGetSubGroup(CFDictionaryRef);
extern CFStringRef IOReportChannelGetChannelName(CFDictionaryRef);
extern CFStringRef IOReportChannelGetUnitLabel(CFDictionaryRef);
extern int64_t IOReportSimpleGetIntegerValue(CFDictionaryRef, int);
extern int IOReportStateGetCount(CFDictionaryRef);
extern CFStringRef IOReportStateGetNameForIndex(CFDictionaryRef, int);
extern int64_t IOReportStateGetResidency(CFDictionaryRef, int);

static void cftext(CFStringRef value, char *buffer, size_t size) {
    buffer[0] = 0;
    if (value) CFStringGetCString(value, buffer, size, kCFStringEncodingUTF8);
}
static const void *property(CFDictionaryRef dictionary, const char *name) {
    if (!dictionary) return NULL;
    CFStringRef key = CFStringCreateWithCString(NULL, name, kCFStringEncodingUTF8);
    const void *value = CFDictionaryGetValue(dictionary, key);
    CFRelease(key);
    return value;
}
CFDictionaryRef GRReportCopyChannels(void) {
    CFDictionaryRef all = IOReportCopyAllChannels(0, 0);
    if (!all) return NULL;
    CFArrayRef array = property(all, "IOReportChannels");
    if (!array || CFGetTypeID(array) != CFArrayGetTypeID()) { CFRelease(all); return NULL; }
    CFMutableArrayRef selected = CFArrayCreateMutable(NULL, 0, &kCFTypeArrayCallBacks);
    for (CFIndex i = 0; i < CFArrayGetCount(array); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(array, i);
        char group[128], subgroup[128], name[128];
        cftext(IOReportChannelGetGroup(item), group, sizeof(group));
        cftext(IOReportChannelGetSubGroup(item), subgroup, sizeof(subgroup));
        cftext(IOReportChannelGetChannelName(item), name, sizeof(name));
        if ((!strcmp(group, "CPU Stats") && !strcmp(subgroup, "CPU Core Performance States"))
            || (!strcmp(group, "GPU Stats") && (!strcmp(subgroup, "GPU Performance States") || !strcmp(subgroup, "Temperature")))
            || (!strcmp(group, "Energy Model") && (strstr(name, "CPU Energy") || !strcmp(name, "GPU Energy")))
            || (!strcmp(group, "PMP") && !strcmp(subgroup, "Energy Counters")
                && (!strcmp(name, "ECPU") || !strcmp(name, "PCPU") || !strcmp(name, "GPU"))))
            CFArrayAppendValue(selected, item);
    }
    CFMutableDictionaryRef result = CFDictionaryCreateMutableCopy(NULL, 0, all);
    CFDictionarySetValue(result, CFSTR("IOReportChannels"), selected);
    CFRelease(selected); CFRelease(all);
    return result;
}
CFDictionaryRef GRReportSubscribe(CFDictionaryRef channels, void **subscription) {
    CFMutableDictionaryRef subscribed = NULL;
    CFMutableDictionaryRef mutable = CFDictionaryCreateMutableCopy(NULL, 0, channels);
    *subscription = IOReportCreateSubscription(NULL, mutable, &subscribed, 0, NULL);
    CFRelease(mutable);
    if (!*subscription) { if (subscribed) CFRelease(subscribed); return NULL; }
    return subscribed;
}
void GRReportClose(void *subscription) { if (subscription) CFRelease(subscription); }
CFDictionaryRef GRReportCopySamples(void *subscription, CFDictionaryRef channels) { return IOReportCreateSamples(subscription, (CFMutableDictionaryRef)channels, NULL); }
CFDictionaryRef GRReportCopyDelta(CFDictionaryRef previous, CFDictionaryRef current) { return IOReportCreateSamplesDelta(previous, current, NULL); }
CFStringRef GRReportGroup(CFDictionaryRef item) { return IOReportChannelGetGroup(item); }
CFStringRef GRReportSubgroup(CFDictionaryRef item) { return IOReportChannelGetSubGroup(item); }
CFStringRef GRReportName(CFDictionaryRef item) { return IOReportChannelGetChannelName(item); }
CFStringRef GRReportUnit(CFDictionaryRef item) { return IOReportChannelGetUnitLabel(item); }
int64_t GRReportInteger(CFDictionaryRef item) { return IOReportSimpleGetIntegerValue(item, 0); }
int GRReportStateCount(CFDictionaryRef item) { return IOReportStateGetCount(item); }
CFStringRef GRReportStateName(CFDictionaryRef item, int index) { return IOReportStateGetNameForIndex(item, index); }
int64_t GRReportResidency(CFDictionaryRef item, int index) { return IOReportStateGetResidency(item, index); }
