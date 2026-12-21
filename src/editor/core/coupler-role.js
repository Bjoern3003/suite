export const hasDeviceNumber = (device) => { const m = /^\d+\.\d+\.(\d+)$/.exec(String(device?.address ?? '')); return !!m && Number(m[1]) !== 0; };
export const isSegmentCoupler = (device) => hasDeviceNumber(device) && device?.segmentCoupler === true;
