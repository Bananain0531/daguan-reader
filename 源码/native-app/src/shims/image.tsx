import {forwardRef, type ImgHTMLAttributes} from 'react';
type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {src: string | {src: string}; unoptimized?: boolean; priority?: boolean; fill?: boolean; quality?: number; placeholder?: string; blurDataURL?: string};
export default forwardRef<HTMLImageElement, Props>(function Image({src, unoptimized: _unoptimized, priority, fill, quality: _quality, placeholder: _placeholder, blurDataURL: _blur, style, ...props}, ref) {
  return <img {...props} ref={ref} src={typeof src === 'string' ? src : src.src} loading={priority ? 'eager' : props.loading} style={fill ? {position: 'absolute', inset: 0, width: '100%', height: '100%', ...style} : style}/>;
});
