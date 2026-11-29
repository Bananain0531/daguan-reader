import {portableFiles, savePortableBlob} from './portable-files';

export async function exportBookNotes(text: string, filename: string, useSystemPicker: boolean) {
  const blob = new Blob([text], {type: 'text/markdown;charset=utf-8'});
  if (useSystemPicker && portableFiles()) {
    await savePortableBlob(blob, filename);
    return true;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return false;
}
