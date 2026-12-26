// Replies can arrive out of order when actions come quickly. A reply to an older request than one
// already shown is replaced by a fresh read, so the screen never goes back in time.
export function inOrder<T>(reload: () => Promise<T>, show: (value: T) => void) {
  let issued = 0;
  let shown = 0;
  return async (work: Promise<T>) => {
    issued += 1;
    let ticket = issued;
    let value = await work;
    while (ticket < shown) {
      issued += 1;
      ticket = issued;
      value = await reload();
    }
    shown = ticket;
    show(value);
    return value;
  };
}
