export declare function handleCatalogChat(
  request: Request,
  observeAfterResponse?: (task: () => Promise<void>) => void,
): Promise<Response>;
