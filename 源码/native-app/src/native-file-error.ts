// Fixed support identifiers only: never format an incoming operation as text.
const stages: Record<string, string> = {
  path_metadata: 'F01', directory_open: 'F02', directory_metadata: 'F03',
  directory_identity: 'F04', directory_create: 'F05', file_open: 'F06',
  file_metadata: 'F07', marker_open: 'F08', marker_metadata: 'F09', marker_read: 'F10',
  scratch_create: 'F11', scratch_write: 'F12', scratch_flush: 'F13', scratch_sync: 'F14',
  file_seek: 'F15', file_read: 'F16', snapshot_copy: 'F17', snapshot_seek: 'F18',
  snapshot_read: 'F19', grants_open: 'F20', grants_metadata: 'F21', grants_read: 'F22',
  grants_commit: 'F23', service_state: 'F24', library_lock: 'F25', profile_lock: 'F26',
  file_commit: 'F27', cache_create: 'F28', directory_list: 'F29', file_remove: 'F30',
  file_operation: 'F31',
};

export function nativeFileError(value: unknown): Error {
  const detail = value as {code?: string; message?: string; operation?: unknown; osCode?: unknown} | null;
  const stage = typeof detail?.operation === 'string' && Object.hasOwn(stages, detail.operation) ? stages[detail.operation] : undefined;
  const os = typeof detail?.osCode === 'number' && Number.isSafeInteger(detail.osCode) && detail.osCode >= 0 && detail.osCode <= 0x7fffffff ? detail.osCode : undefined;
  const suffix = stage ? `（诊断 ${stage}${os === undefined ? '' : '-' + os}）` : '';
  if (detail?.code === 'not_found') return new DOMException((detail.message || '文件不存在') + suffix, 'NotFoundError');
  if (detail?.code === 'linked_path' || detail?.code === 'library_identity_changed' || detail?.code === 'unknown_handle') return new DOMException((detail.message || '资料库授权已失效') + suffix, 'NotAllowedError');
  if (value instanceof Error && !suffix) return value;
  return new Error((detail?.message || '本地资料库操作未完成，请重新选择原文件夹。') + suffix);
}
