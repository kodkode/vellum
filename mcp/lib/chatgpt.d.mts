export function handleAuthenticatedRequest(request: Request, options: {
  vellum: { pageUrl(id: string): string; query: (...args: never[]) => Promise<unknown>; mutation?: (...args: never[]) => Promise<unknown> };
  create: boolean;
}): Promise<Response>;
