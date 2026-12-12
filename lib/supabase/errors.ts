export type ServiceResult<T> = { data: T; error: null } | { data: null; error: string };

export function toServiceResult<T>(data: T | null, error: { message: string } | null): ServiceResult<T> {
  if (error) return { data: null, error: error.message };
  if (data === null) return { data: null, error: 'The request returned no data.' };
  return { data, error: null };
}
