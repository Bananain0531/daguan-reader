"""Prepare the bundled CC0 field recordings; not run during an application build."""
import argparse, json, pathlib, subprocess, hashlib, re
import numpy as np
parser=argparse.ArgumentParser()
parser.add_argument('--ffmpeg', required=True)
parser.add_argument('--source-dir', required=True)
parser.add_argument('--output-dir', required=True)
parser.add_argument('--scenes', nargs='+', help='Regenerate only these scenes and retain the other report entries')
args=parser.parse_args()
source=pathlib.Path(args.source_dir); output=pathlib.Path(args.output_dir)
output.mkdir(parents=True, exist_ok=True)
rate=48000; duration=180; overlap=4
tracks=[["rain","852917",30,"Garuda1982","mp3"],["ocean","1448",45,"Joseph SARDIN","ogg"],["summer","1880",40,"Joseph SARDIN","ogg"],["fire","729396",10,"HECKFRICKER","mp3"],["birds","2749",30,"Joseph SARDIN","ogg"],["stream","2754",20,"Pierre SIBANARCO","ogg"],["wind","0904",10,"Joseph SARDIN","ogg"],["dawn","1906",30,"Joseph SARDIN","ogg"],["tent","0820",6,"Joseph SARDIN","ogg"],["meadow","1350",10,"Joseph SARDIN","ogg"]]
report_path=source/'asset-report.json'
report=json.loads(report_path.read_text(encoding='utf8')) if args.scenes and report_path.exists() else []
for scene, recording, start, author, extension in tracks:
    if args.scenes and scene not in args.scenes: continue
    raw=source/(scene+'-normalized.f32')
    subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-ss',str(start),'-i',str(source/(recording+'.'+extension)),'-t',str(duration+overlap+8.1),'-af','highpass=f=40,loudnorm=I=-20:LRA=11:TP=-3','-ar',str(rate),'-ac','2','-f','f32le',str(raw)],check=True)
    values=np.fromfile(raw,dtype='<f4').reshape(-1,2)
    length=int(rate*duration); cross=int(rate*overlap)
    assert len(values)>=length+cross
    # Match the whole four-second head/tail energy contour, not only one sample.
    # Both channels share one edit point, preserving the stereo field.
    window=rate//4
    def energy(block):
        return np.sqrt(np.mean(block.astype(np.float64).reshape(-1,window,2)**2,axis=(1,2))+1e-12)
    candidates=range(0,min(8*rate,len(values)-length-cross)+1,rate//4)
    def mismatch(offset):
        head=energy(values[offset:offset+cross]); tail=energy(values[offset+length:offset+length+cross])
        join_before=energy(values[offset+length-window:offset+length])[0]
        join_after=energy(values[offset+length:offset+length+window])[0]
        return float(np.mean(np.abs(20*np.log10(head/tail)))+2*abs(20*np.log10(join_before/join_after)))
    offset=min(candidates,key=mismatch)
    # Place the actual wrap near a quiet crossing in both stereo channels.
    fine=np.arange(max(0,offset-rate//40),min(len(values)-length-cross,offset+rate//40)+1)
    ends=fine+length; origin=int(ends[0]-window)
    power=np.mean(values[origin:int(ends[-1]+window)].astype(np.float64)**2,axis=1)
    integral=np.concatenate(([0.],np.cumsum(power))); positions=ends-origin
    before=np.sqrt((integral[positions]-integral[positions-window])/window+1e-12)
    after=np.sqrt((integral[positions+window]-integral[positions])/window+1e-12)
    crossing=np.maximum(np.max(np.abs(values[ends]),axis=1),np.max(np.abs(values[ends-1]),axis=1))
    score=crossing/(before+after)+2*np.abs(20*np.log10(before/after))
    offset=int(fine[np.argmin(score)])
    source_start=start+offset/rate
    selected=values[offset:offset+length+cross]
    loop=selected[:length].copy()
    phase=np.linspace(0,1,cross,dtype=np.float32)[:,None]
    angle=(phase*phase*(3-2*phase))*(np.pi/2)
    # The buffer starts with the natural continuation of its ending; the
    # equal-power, zero-slope blend returns to the beginning without silence.
    loop[:cross]=selected[length:length+cross]*np.cos(angle)+selected[:cross]*np.sin(angle)
    loop-=loop.mean(axis=0,dtype=np.float64)
    peak=float(np.max(np.abs(loop)))
    if peak>.7: loop*=.7/peak
    assert np.isfinite(loop).all()
    prepared=source/(scene+'-loop.f32');loop.astype('<f4').tofile(prepared)
    if scene=='fire':
        # Keep the natural crackle but tame isolated sharp pops before matching level.
        threshold=float(np.sqrt(np.mean(loop.astype(np.float64)**2)))*6
        loop=np.tanh(loop/threshold)*threshold
        loop.astype('<f4').tofile(prepared)
        measure=subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-f','f32le','-ar',str(rate),'-ac','2','-i',str(prepared),'-af','loudnorm=I=-20:TP=-3:LRA=11:print_format=json','-f','null','-'],check=True,capture_output=True,text=True)
        stats=json.loads(re.search(r'\{\s*"input_i"[\s\S]*?\}',measure.stderr).group())
        gain=min(10**((-20-float(stats['input_i']))/20),.5/float(np.max(np.abs(loop))))
        loop*=gain
        loop.astype('<f4').tofile(prepared)
    target=output/(scene+'.ogg')
    subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-f','f32le','-ar',str(rate),'-ac','2','-i',str(prepared),'-c:a','libopus','-b:a','96k','-vbr','on','-application','audio','-map_metadata','-1','-metadata','artist='+author,'-metadata','copyright=CC0 1.0','-metadata','comment=Edited CC0 field recording; source '+recording,str(target)],check=True)
    # Measure the delivered, decoded asset rather than only the PCM intermediate.
    decoded=source/(scene+'-delivered.f32')
    subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-i',str(target),'-f','f32le','-ac','2','-ar',str(rate),str(decoded)],check=True)
    data=np.fromfile(decoded,dtype='<f4').reshape(-1,2)
    assert len(data)==length and np.isfinite(data).all()
    # Opus may reconstruct transient peaks above the PCM master. Set a header
    # gain after measuring the encoded file; this avoids another lossy encode.
    output_gain=0
    decoded_peak=float(np.max(np.abs(data)))
    if decoded_peak>.8:
        output_gain=int(np.floor(256*20*np.log10(.75/decoded_peak)))
        attenuated=output/(scene+'-attenuated.ogg')
        subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-i',str(target),'-map','0:a:0','-c:a','copy','-bsf:a','opus_metadata=gain='+str(output_gain),str(attenuated)],check=True)
        attenuated.replace(target)
        subprocess.run([args.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-i',str(target),'-f','f32le','-ac','2','-ar',str(rate),str(decoded)],check=True)
        data=np.fromfile(decoded,dtype='<f4').reshape(-1,2)
    assert len(data)==length and np.isfinite(data).all() and float(np.max(np.abs(data)))<.81
    rms=float(np.sqrt(np.mean(data.astype(np.float64)**2)))
    step=np.abs(np.diff(data,axis=0)); seam=float(np.max(np.abs(data[0]-data[-1])))
    report=[item for item in report if item['scene']!=scene]
    report.append(dict(outputGainDb=output_gain/256,scene=scene,source=recording,author=author,start=source_start,duration=duration,overlap=overlap,bytes=target.stat().st_size,sha256=hashlib.sha256(target.read_bytes()).hexdigest(),rms=rms,peak=float(np.max(np.abs(data))),seamStep=seam,p99Step=float(np.quantile(step,.99)),joinEnergyDeltaDb=float(abs(20*np.log10(energy(data[:window])[0]/energy(data[-window:])[0]))),overlapMismatchDb=mismatch(offset)))
report.sort(key=lambda item:[track[0] for track in tracks].index(item['scene']))
report_path.write_text(json.dumps(report,indent=2),encoding='utf8')
print(json.dumps(report,indent=2))
