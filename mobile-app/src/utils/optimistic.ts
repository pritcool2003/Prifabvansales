export async function withOptimisticRollback<T>({
  applyOptimistic,
  rollback,
  commit,
  action,
}: {
  applyOptimistic: () => void;
  rollback: () => void;
  commit?: (result: T) => void;
  action: () => Promise<T>;
}) {
  applyOptimistic();
  try {
    const result = await action();
    commit?.(result);
    return result;
  } catch (error) {
    rollback();
    throw error;
  }
}
