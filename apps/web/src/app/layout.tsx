import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'Jewelry Image Study',description:'A small upload, image-study and Colab reconstruction experiment.'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en" suppressHydrationWarning><body suppressHydrationWarning>{children}</body></html>;}
