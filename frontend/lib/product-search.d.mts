export interface ProductSearchOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'error'>;
}

export declare function handleProductSearch(
  request: Request,
  options?: ProductSearchOptions,
): Promise<Response>;

export declare const MAX_PRODUCT_RESULTS: number;
