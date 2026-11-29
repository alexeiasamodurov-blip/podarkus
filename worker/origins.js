export function isAllowedOrigin(origin, env) {
  return typeof origin === 'string' && origin.length > 0 &&
    (origin === env.ALLOWED_ORIGIN || origin === env.ADDITIONAL_ORIGIN);
}
