// Transactions need a replica set or a sharded cluster (mongos).
// There is deliberately NO non-transactional fallback.
export function assertTransactionsSupported(
  hello: Record<string, unknown>,
): void {
  const isReplicaSet =
    typeof hello.setName === 'string' && hello.setName.length > 0;
  const isMongos = hello.msg === 'isdbgrid';

  if (!isReplicaSet && !isMongos) {
    throw new Error(
      'Provider Portfolio requires MongoDB transactions, but the connected ' +
        'database is a standalone server. Use a replica set (or a sharded ' +
        'cluster) and restart the application.',
    );
  }
}