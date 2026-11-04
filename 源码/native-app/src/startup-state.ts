export type StartupIdentity = {kind: 'guest'} | {kind: 'account'; id: string};
export type LibrarySelection = {id: string; name: string; kind: 'folder'};
export type StartupState = {generation: number; phase: 'auth' | 'library' | 'ready'; identity: StartupIdentity | null; library: LibrarySelection | null};
export type StartupAction = {type: 'guest'} | {type: 'verified-account'; id: string} | {type: 'library-ready'; generation: number; library: LibrarySelection} | {type: 'library-disconnected'} | {type: 'signed-out'};
export const initialStartupState: StartupState = {generation: 0, phase: 'auth', identity: null, library: null};
/** Navigation state only. Never creates an account, changes a workspace or mutates data. */
export function startupReducer(state: StartupState, action: StartupAction): StartupState {
  if (action.type === 'signed-out') return {...state, generation: state.generation + 1, phase: 'auth', identity: null};
  if (action.type === 'guest') return state.phase === 'auth' ? {generation: state.generation + 1, phase: 'library', identity: {kind: 'guest'}, library: state.library} : state;
  if (action.type === 'verified-account') {
    if (!action.id.startsWith('transight:') || action.id.length <= 'transight:'.length) return state;
    if (state.identity?.kind === 'account' && state.identity.id === action.id) return state;
    return {generation: state.generation + 1, phase: 'library', identity: {kind: 'account', id: action.id}, library: state.library};
  }
  if (action.type === 'library-ready') {
    if (state.phase !== 'library' || action.generation !== state.generation || !state.identity || action.library.kind !== 'folder' || !action.library.id.trim() || !action.library.name.trim()) return state;
    return {...state, phase: 'ready', library: {...action.library}};
  }
  if (action.type === 'library-disconnected') return state.identity ? {...state, generation: state.generation + 1, phase: 'library', library: null} : state;
  return state;
}

