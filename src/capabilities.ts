import type { CapabilityMap } from './types.js';

export const noCapabilities = (): CapabilityMap => ({
  calendars: { list: false, create: false, update: false, delete: false, share: false },
  events: { list: false, create: false, update: false, delete: false, move: false, duplicate: false, attachments: false, conferenceData: false },
  sync: { incremental: false, webhook: false, polling: false },
  availability: { freeBusy: false, suggestedTimes: false }
});

export const mergeCapabilities = (base: CapabilityMap, patch: PartialDeep<CapabilityMap>): CapabilityMap => ({
  calendars: { ...base.calendars, ...patch.calendars },
  events: { ...base.events, ...patch.events },
  sync: { ...base.sync, ...patch.sync },
  availability: { ...base.availability, ...patch.availability }
});

export const standardProviderCapabilities = (patch: PartialDeep<CapabilityMap> = {}): CapabilityMap => mergeCapabilities(mergeCapabilities(noCapabilities(), {
  calendars: { list: true },
  events: { list: true, create: true, update: true, delete: true },
  sync: { polling: true }
}), patch);

type PartialDeep<T> = { [K in keyof T]?: Partial<T[K]> };
