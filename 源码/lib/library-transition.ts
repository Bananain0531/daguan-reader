import {installDiskLibraryTransitionGuard,getDiskLibraryState} from './local-data/disk-library';
import {flushReaderSaveBarriers} from './reader-save-lifecycle';
import {preparePreprocessingLibrarySwitch} from './local-assist/preprocessing';

/** Every native library activation, including archive restore, crosses this barrier. */
export function installReaderLibraryTransitions() {
  installDiskLibraryTransitionGuard(async () => {
    const owner = getDiskLibraryState().id;
    if (!owner) return;
    await preparePreprocessingLibrarySwitch(owner);
    if (!await flushReaderSaveBarriers()) throw new Error('当前阅读记录尚未保存，已保留原资料库。请重试保存后再切换。');
    if (getDiskLibraryState().id !== owner) throw new Error('资料库已变化，请重新选择。');
  });
}
