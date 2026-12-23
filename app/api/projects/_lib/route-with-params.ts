import { createApiRoute, type ApiRouteResult } from "../../_lib/route-handler";

export interface ParamRouteContext<P> {
  params: Promise<P>;
}

/** 把动态段参数绑定到统一 route 包装；requestId、错误信封与 no-store 都复用包装实现。 */
export function createParamApiRoute<P>(
  action: (request: Request, params: P) => Promise<ApiRouteResult> | ApiRouteResult,
): (request: Request, context: ParamRouteContext<P>) => Promise<Response> {
  return async (request, context) => {
    const params = await context.params;
    return createApiRoute(({ request: inbound }) => action(inbound, params))(request);
  };
}
