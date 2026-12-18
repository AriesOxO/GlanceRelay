#ifndef GLANCERELAY_SENSORS_BRIDGE_H
#define GLANCERELAY_SENSORS_BRIDGE_H
#include <CoreFoundation/CoreFoundation.h>
#include <stdint.h>

uint32_t GRSMCOpen(void);
void GRSMCClose(uint32_t connection);
int GRSMCRead(uint32_t connection, const char *key, double *value);
int GRSMCKeyAtIndex(uint32_t connection, uint32_t index, char *key);

CFDictionaryRef GRReportCopyChannels(void) CF_RETURNS_RETAINED;
CFDictionaryRef GRReportSubscribe(CFDictionaryRef channels, void **subscription) CF_RETURNS_RETAINED;
void GRReportClose(void *subscription);
CFDictionaryRef GRReportCopySamples(void *subscription, CFDictionaryRef channels) CF_RETURNS_RETAINED;
CFDictionaryRef GRReportCopyDelta(CFDictionaryRef previous, CFDictionaryRef current) CF_RETURNS_RETAINED;
CFStringRef GRReportGroup(CFDictionaryRef item) CF_RETURNS_NOT_RETAINED;
CFStringRef GRReportSubgroup(CFDictionaryRef item) CF_RETURNS_NOT_RETAINED;
CFStringRef GRReportName(CFDictionaryRef item) CF_RETURNS_NOT_RETAINED;
CFStringRef GRReportUnit(CFDictionaryRef item) CF_RETURNS_NOT_RETAINED;
int64_t GRReportInteger(CFDictionaryRef item);
int GRReportStateCount(CFDictionaryRef item);
CFStringRef GRReportStateName(CFDictionaryRef item, int index) CF_RETURNS_NOT_RETAINED;
int64_t GRReportResidency(CFDictionaryRef item, int index);

typedef struct GRHardware GRHardware;
typedef struct {
    double cpuTemperature, gpuTemperature, cpuClock, gpuClock;
    double cpuPower, gpuPower, gpuUsage, gpuUsedMemory;
    double efficiencyClock, performanceClock;
    int fanCount, smcAvailable, reportAvailable, cpuPowerSource, gpuPowerSource;
} GRHardwareSample;
GRHardware *GRHardwareOpen(void);
void GRHardwareClose(GRHardware *hardware);
GRHardwareSample GRHardwareRead(GRHardware *hardware, double elapsed);
double GRHardwareFanRPM(GRHardware *hardware, int index);
#endif
