import { ApiError, apiFetch } from "../../shared/api/client";

export type ReadResult<T> = { kind: "ok"; data: T } | { kind: "failure"; error: ApiError };

// 浏览器侧统一读路径：相对路径直接走同源请求（03-frontend §1）。
export const readResource = async <T>(path: string): Promise<ReadResult<T>> => {
  try {
    return { kind: "ok", data: await apiFetch<T>(path) };
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    return { kind: "failure", error };
  }
};
