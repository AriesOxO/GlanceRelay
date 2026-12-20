'use strict';
const scanDuration = 15000;
function normalizeUuid(value) {
  if (typeof value !== 'string') return '';
  const uuid = value.toLowerCase();
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(uuid) ? uuid : '';
}
function serviceUuids(device) {
  return Array.from(new Set([...(device.advertisServiceUUIDs || []), ...Object.keys(device.serviceData || {})].map(normalizeUuid).filter(Boolean)));
}
function discoverService(device, savedService) {
  if (!device || !device.deviceId || device.connectable === false) return '';
  const saved = normalizeUuid(savedService);
  if (saved && serviceUuids(device).includes(saved)) return saved;
  return '';
}
function hasProductCharacteristics(characteristics) {
  const write = '4f903ce3-e2d0-4e3e-9b4b-f79be9027733', notify = '4f903ce3-e2d0-4e3e-9b4b-f79be9027734';
  return characteristics.some(value => normalizeUuid(value.uuid) === write && value.properties && value.properties.write)
    && characteristics.some(value => normalizeUuid(value.uuid) === notify && value.properties && (value.properties.notify || value.properties.indicate));
}
module.exports = { normalizeUuid, serviceUuids, discoverService, hasProductCharacteristics, scanDuration };
