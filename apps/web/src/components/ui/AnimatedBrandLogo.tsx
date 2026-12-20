import { useEffect, useId, useRef, useState, type AnimationEvent, type CSSProperties, type ReactNode } from 'react';
import { LOGO_EASING, LOGO_HEIGHT, LOGO_WIDTH, logoAssets, logoLetters, logoPorts, type LogoAsset } from './animatedBrandLogoData';
import './animatedBrandLogo.css';

export type AnimatedBrandLogoProps = {
  width?: CSSProperties['width'];
  className?: string;
  label?: string;
  /** Changing this value restarts the same animation without timers. */
  replayKey?: string | number;
  durationMs?: number;
  delayMs?: number;
  animate?: boolean;
  onComplete?: () => void;
};

type MotionStyle = CSSProperties & { [property: `--abl-${string}`]: string | number };

function Asset({ name, x = 0, y = 0 }: { name: LogoAsset; x?: number; y?: number }) {
  const { width, height } = logoAssets[name];
  return <image href={`/images/brand/animation/${name}`} x={x} y={y} width={width} height={height}
    preserveAspectRatio="xMinYMin meet" data-logo-asset={name} />;
}

function Position({ x, y, closedX = x, closedY = y, children }: {
  x: number; y: number; closedX?: number; closedY?: number; children: ReactNode;
}) {
  return <g transform={`translate(${x} ${y})`}>
    <g className="abl-position" style={{ '--abl-from-x': `${closedX - x}px`, '--abl-from-y': `${closedY - y}px` } as MotionStyle}>
      {children}
    </g>
  </g>;
}

function Fade({ from = 0, to = 1, children }: { from?: number; to?: number; children: ReactNode }) {
  return <g className="abl-opacity" style={{ '--abl-from-opacity': from, '--abl-to-opacity': to } as MotionStyle}>{children}</g>;
}

function Wire({ asset, x, y, closedX = x, closedY = y, closedWidth, width, closed = false }: {
  asset: LogoAsset; x: number; y: number; closedX?: number; closedY?: number;
  closedWidth: number; width: number; closed?: boolean;
}) {
  const intrinsic = logoAssets[asset].width;
  return <Position x={x} y={y} closedX={closedX} closedY={closedY}>
    <Fade from={closed ? 1 : 0} to={closed ? 0 : 1}>
      <g className="abl-scale-x" style={{ '--abl-from-scale': closedWidth / intrinsic, '--abl-to-scale': width / intrinsic } as MotionStyle}>
        <Asset name={asset} />
      </g>
    </Fade>
  </Position>;
}

function Port({ index }: { index: number }) {
  const port = logoPorts[index];
  return <Position x={port.x} y={port.y} closedX={port.closedX} closedY={port.closedY}>
    <Fade from={port.visible ? 1 : 0}>
      <Asset name={port.inner} x={port.inset} y={port.inset} />
      <Asset name={port.ring} />
    </Fade>
  </Position>;
}

/** One continuous Figma transition: 200ms hold + 1600ms SVG/CSS expansion. */
export default function AnimatedBrandLogo({
  width = 320, className = '', label = 'OVERDRIVE', replayKey = 0,
  durationMs = 1600, delayMs = 200, animate = true, onComplete,
}: AnimatedBrandLogoProps) {
  const id = `overdrive-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const completed = useRef(false);
  const completionCallback = useRef(onComplete);
  const [paused, setPaused] = useState(() => typeof document !== 'undefined' && document.hidden);
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 1600;
  const safeDelay = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 200;

  useEffect(() => { completionCallback.current = onComplete; }, [onComplete]);
  useEffect(() => {
    const update = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    completed.current = false;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finishStatic = () => {
      if ((!animate || media.matches) && !completed.current) {
        completed.current = true;
        completionCallback.current?.();
      }
    };
    finishStatic();
    media.addEventListener('change', finishStatic);
    return () => media.removeEventListener('change', finishStatic);
  }, [animate, replayKey]);

  function finish(event: AnimationEvent<SVGSVGElement>) {
    if (event.target !== event.currentTarget || event.animationName !== 'abl-complete' || completed.current) return;
    completed.current = true;
    completionCallback.current?.();
  }

  return <svg key={replayKey} className={`animated-brand-logo ${className}`.trim()} viewBox={`0 0 ${LOGO_WIDTH} ${LOGO_HEIGHT}`}
    width={LOGO_WIDTH} height={LOGO_HEIGHT} role={label ? 'img' : undefined} aria-label={label || undefined}
    aria-hidden={label ? undefined : true} focusable="false" data-animated={animate} data-paused={paused}
    style={{ width, '--abl-duration': `${safeDuration}ms`, '--abl-delay': `${safeDelay}ms`, '--abl-easing': LOGO_EASING } as MotionStyle}
    onAnimationEnd={finish}>
    <defs>
      {logoLetters.map(letter => <clipPath key={letter.name} id={`${id}-${letter.name}`} clipPathUnits="userSpaceOnUse">
        <rect width={logoAssets[letter.asset].width} height={logoAssets[letter.asset].height}
          className="abl-reveal" style={{ '--abl-from-scale': 0 } as MotionStyle} />
      </clipPath>)}
      <mask id={`${id}-D`} x={-100} y={-100} width={400} height={400}
        maskUnits="userSpaceOnUse" style={{ maskType: 'alpha' }}>
        <g className="abl-mask"><Asset name="mask-closed.svg" /></g>
      </mask>
    </defs>
    {logoLetters.map(letter => <Position key={letter.name} x={letter.x} y={letter.y} closedX={letter.closedX}>
      <g clipPath={`url(#${id}-${letter.name})`} data-logo-letter={letter.name}><Asset name={letter.asset} /></g>
    </Position>)}
    <Position x={662.311} y={3.591} closedX={22.484}>
      <g mask={`url(#${id}-D)`} data-logo-letter="D">
        <Asset name="letter-d.svg" /><Asset name="letter-d-detail.svg" x={148.83} y={106.23} />
      </g>
    </Position>
    <Position x={18.4578} y={0}><g data-logo-letter="O"><Asset name="letter-o.svg" /></g></Position>
    <Wire asset="wire-o.svg" x={177.003} y={88.891} closedY={89.163} closedWidth={50.905} width={50.905} />
    {[2, 1, 0].map(index => <Port key={index} index={index} />)}
    <Wire asset="wire-d-left.svg" x={554.895} y={96.279} closedX={180.215} closedY={96.312} closedWidth={7.022} width={112.384} />
    <Wire asset="wire-d-right.svg" x={815.264} y={96.279} closedX={175.438} closedY={91.414} closedWidth={152.834} width={76.409} />
    <Wire asset="wire-closed.svg" x={17.66} y={88.891} closedY={90.265} closedWidth={154.393} width={794.219} closed />
    {[3, 6, 4, 5].map(index => <Port key={index} index={index} />)}
  </svg>;
}

