// File names we write. Only characters the case schema accepts.
export const shortId = (id: string) => id.slice(0, 8);

export const slug = (name: string) => name.normalize('NFKD').replaceAll(/\p{M}/gu, '').toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-').slice(0, 40).replaceAll(/^-+|-+$/gu, '') || 'channel';
