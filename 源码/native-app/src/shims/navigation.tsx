import {useMemo} from 'react';
import {nativeRouter, useLocation} from '../router';
export function useRouter() {return nativeRouter;}
export function usePathname() {return useLocation().split('?')[0];}
export function useSearchParams() {const location = useLocation();return useMemo(() => new URLSearchParams(location.split('?')[1] || ''), [location]);}
