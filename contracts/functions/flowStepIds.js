// Spectral custom function: `x-internal: true` goes with roles [INTERNAL] and nothing else does.
export default function flowStepIds(operation, _opts, context) {
  const roles = operation?.['x-roles'];
  if (!Array.isArray(roles)) return [];
  const internalRole = roles.includes('INTERNAL');
  const internalFlag = operation['x-internal'] === true;
  if (internalRole !== internalFlag) {
    return [
      {
        message: internalRole
          ? 'x-roles has INTERNAL but x-internal is not true'
          : 'x-internal is true but x-roles lacks INTERNAL',
        path: [...context.path],
      },
    ];
  }
  return [];
}
