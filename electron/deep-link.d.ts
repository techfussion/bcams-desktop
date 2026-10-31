export function parseDeepLink(
  rawUrl: string | null | undefined
): { route: string; token: string } | null;
