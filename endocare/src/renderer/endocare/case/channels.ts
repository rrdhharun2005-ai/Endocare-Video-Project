// Which channel a chosen file most likely belongs to.

const words = (text: string) => text.toLowerCase().match(/\p{L}+/gu)?.filter((word) => word.length > 1) ?? [];

/** A word of the file name counts when it is the channel's word or a long enough start of it, as in "endo". */
const matches = (fileWords: string[], word: string) => fileWords.some((part) => part === word || (part.length >= 4 && word.startsWith(part)));

function byName(fileName: string, channels: { id: string, name: string }[]) {
  const fileWords = words(fileName.replace(/\.[^.]*$/u, ''));
  const scores = channels.map(({ id, name }) => ({ id, score: words(name).filter((word) => matches(fileWords, word)).length }));
  const best = Math.max(0, ...scores.map(({ score }) => score));
  const winners = scores.filter(({ score }) => score === best);
  return best > 0 && winners.length === 1 ? winners[0]!.id : null;
}

// One channel id per file. A name that says which channel wins. The rest take, in order, the channels that nothing has
// claimed and that are not yet `filled` with recordings; when those run out they go round all channels again.
export function guessChannels(fileNames: string[], channels: { id: string, name: string }[], filled: ReadonlySet<string> = new Set()): string[] {
  const named = fileNames.map((name) => byName(name, channels));
  const claimed = new Set(named);
  const free = channels.filter(({ id }) => !claimed.has(id) && !filled.has(id));
  const order = free.length > 0 ? free : channels;
  let next = 0;
  return named.map((id) => {
    if (id != null) return id;
    const channel = order[next % order.length];
    next += 1;
    return channel?.id ?? '';
  });
}
