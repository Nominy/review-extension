/**
 * @template Input, Reply
 * @param {(task: Input, signal?: AbortSignal) => Promise<Reply>} run
 * @returns {(task: Input, signal?: AbortSignal) => Promise<Reply>}
 */
export function createSerialRunner(run) {
  let tail = Promise.resolve();
  return (input, signal) => {
    const result = tail.then(() => {
      signal?.throwIfAborted();
      return run(input, signal);
    });
    tail = result.then(
      () => {},
      () => {}
    );
    return result;
  };
}
