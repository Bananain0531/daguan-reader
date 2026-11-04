import type { Metadata } from 'next';
import './globals.css';
import ReadingPreferencesProvider from '@/components/reading-preferences-provider';
import LibraryAccess from '@/components/library-access';
export const metadata:Metadata={title:'Transight · 英语阅读器',description:'导入 EPUB、PDF、TXT、MOBI 与 AZW3，在阅读中查词。',icons:{icon:'/transight-icon.svg',shortcut:'/transight-icon.svg',apple:'/transight-icon.png'}};
export default function RootLayout({children}:Readonly<{children:React.ReactNode}>){return <html lang="zh-CN"><body><ReadingPreferencesProvider><LibraryAccess>{children}</LibraryAccess></ReadingPreferencesProvider></body></html>;}
