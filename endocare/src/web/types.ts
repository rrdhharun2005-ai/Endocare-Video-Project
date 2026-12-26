// Stands in for common/endocare/types.ts in the browser demo: same contract, media from the page itself.
export * from '../common/endocare/types.ts';

/** `${caseId}/${kind}/${itemId}` to an address the browser can load. Filled in by bridge.ts. */
export const media = new Map<string, string>();
const find = (caseId: string, kind: string, itemId: string) => media.get(`${caseId}/${kind}/${itemId}`) ?? '';

export const trackUrl = (caseId: string, trackId: string) => find(caseId, 'track', trackId);
export const posterUrl = (caseId: string, trackId: string) => find(caseId, 'poster', trackId);
export const stillUrl = (caseId: string, stillId: string) => find(caseId, 'still', stillId);
