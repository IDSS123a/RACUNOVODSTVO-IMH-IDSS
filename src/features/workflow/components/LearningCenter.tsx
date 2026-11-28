import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, RotateCcwIcon } from 'lucide-react';
import { FormDialog } from '@/components/form-dialog';
import { Button } from '@/components/ui/button';
import { LEARNING_LESSONS, type LearningLesson } from '../learning-content';

/** Pixels per second of the slow right-to-left movement: calm, readable while it moves. */
const SPEED = 22;
const AUTOPLAY_KEY = 'learning-center-autoplay';

function readAutoplay(): boolean {
  try {
    return window.localStorage.getItem(AUTOPLAY_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeAutoplay(on: boolean): void {
  try {
    window.localStorage.setItem(AUTOPLAY_KEY, on ? 'on' : 'off');
  } catch {
    // a private window or blocked storage: the choice simply is not remembered
  }
}

function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => {
      setReduced(list.matches);
    };
    list.addEventListener('change', onChange);
    return () => {
      list.removeEventListener('change', onChange);
    };
  }, []);
  return reduced;
}

/**
 * „Uputstvo za rad“ (Operator Learning Center; Director, 2026-11-28) under the three task cards of the home screen.
 * The lesson cards move slowly from right to left in an endless loop. The movement stops on hover, on keyboard
 * focus, while a lesson is open, after Prethodna / Sljedeća, and always with „prefers-reduced-motion“. A click opens
 * the lesson's steps. Only the existing look: Button, FormDialog and the theme colours; no library, no data.
 */
export function LearningCenter(): React.JSX.Element {
  const reduced = useReducedMotion();
  const [autoplay, setAutoplay] = useState(readAutoplay);
  const [playing, setPlaying] = useState(() => readAutoplay());
  const [held, setHeld] = useState(false); // hover or keyboard focus inside the strip
  const [open, setOpen] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const moving = playing && !held && open === null && !reduced;

  // the width of one card plus the gap, and of one full set of cards (the set is drawn twice for a seamless loop)
  const measure = useCallback((): { step: number; loop: number } => {
    const track = trackRef.current;
    const first = track?.children[0] as HTMLElement | undefined;
    const second = track?.children[1] as HTMLElement | undefined;
    const step = first && second ? second.offsetLeft - first.offsetLeft : 280;
    return { step, loop: step * LEARNING_LESSONS.length };
  }, []);

  const place = useCallback((animate: boolean) => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = animate && !reduced ? 'transform 450ms ease' : 'none';
    track.style.transform = `translateX(${-offset.current}px)`;
  }, [reduced]);

  useEffect(() => {
    if (!moving) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const { loop } = measure();
      offset.current = (offset.current + ((now - last) / 1000) * SPEED) % loop;
      last = now;
      place(false);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [moving, measure, place]);

  const jump = (direction: 1 | -1) => {
    const { step, loop } = measure();
    // to the next whole card, so a card is never left half visible
    const position = offset.current / step;
    const index = direction === 1 ? Math.floor(position + 0.01) + 1 : Math.ceil(position - 0.01) - 1;
    offset.current = ((index * step) % loop + loop) % loop;
    setPlaying(false);
    place(true);
  };

  const replay = () => {
    offset.current = 0;
    place(true);
    setPlaying(!reduced);
  };

  const toggleAutoplay = (on: boolean) => {
    setAutoplay(on);
    writeAutoplay(on);
    setPlaying(on && !reduced);
  };

  const lesson: LearningLesson | null = open === null ? null : (LEARNING_LESSONS[open] ?? null);
  const cards = [...LEARNING_LESSONS, ...LEARNING_LESSONS];

  return (
    <section aria-labelledby="learning-title" className="flex min-h-[20rem] flex-1 flex-col gap-4 rounded-xl border bg-muted/30 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="learning-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <BookOpenIcon aria-hidden className="size-5 text-muted-foreground" /> Uputstvo za rad
          <span className="text-sm font-normal text-muted-foreground">· kliknite lekciju za sve korake</span>
        </h2>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Upravljanje uputstvom">
          <Button variant="ghost" size="icon" aria-label="Prethodna lekcija" title="Prethodna" onClick={() => jump(-1)}>
            <ChevronLeftIcon aria-hidden />
          </Button>
          {!reduced && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={playing ? 'Pauziraj kretanje' : 'Pokreni kretanje'}
              aria-pressed={playing}
              title={playing ? 'Pauza' : 'Pokreni'}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <PauseIcon aria-hidden /> : <PlayIcon aria-hidden />}
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Sljedeća lekcija" title="Sljedeća" onClick={() => jump(1)}>
            <ChevronRightIcon aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Ispočetka" title="Ispočetka" onClick={replay}>
            <RotateCcwIcon aria-hidden />
          </Button>
          {!reduced && (
            <label className="ml-2 flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="size-3.5" checked={autoplay} onChange={(e) => toggleAutoplay(e.target.checked)} />
              Automatsko kretanje
            </label>
          )}
        </div>
      </div>

      <div
        ref={viewRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') jump(1);
          if (e.key === 'ArrowLeft') jump(-1);
        }}
        role="region"
        aria-roledescription="traka lekcija"
        aria-label="Lekcije uputstva — strelice lijevo i desno pomjeraju traku"
      >
        <div ref={trackRef} className="absolute inset-y-0 left-0 flex w-max gap-4 will-change-transform">
          {cards.map((item, i) => {
            const copy = i >= LEARNING_LESSONS.length;
            const index = i % LEARNING_LESSONS.length;
            return (
              <button
                key={`${item.id}-${copy ? 'b' : 'a'}`}
                type="button"
                aria-hidden={copy || undefined}
                tabIndex={copy ? -1 : 0}
                onClick={() => setOpen(index)}
                onFocus={() => {
                  // a card reached with Tab is brought into view (the browser would scroll the hidden overflow instead)
                  if (viewRef.current) viewRef.current.scrollLeft = 0;
                  offset.current = index * measure().step;
                  place(true);
                }}
                className="flex h-full w-80 shrink-0 flex-col gap-3 overflow-hidden rounded-xl border-2 bg-card p-5 text-left shadow-sm transition hover:border-primary hover:shadow-md focus-visible:border-primary focus-visible:outline-none xl:w-[26rem]"
              >
                <span className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{index + 1}</span>
                  <span className="text-xs text-muted-foreground">
                    Lekcija {index + 1} od {LEARNING_LESSONS.length} · {item.steps.length} koraka
                  </span>
                </span>
                <span className="text-xl font-semibold leading-snug">{item.title}</span>
                <span className="text-base text-muted-foreground">{item.summary}</span>
                <ol className="min-h-0 flex-1 space-y-1.5 overflow-hidden border-t pt-3 pl-5 text-sm [list-style:decimal] [mask-image:linear-gradient(to_bottom,black_75%,transparent)]">
                  {item.steps.map((step) => (
                    <li key={step.text}>{step.text}</li>
                  ))}
                </ol>
                <span className="text-sm font-medium text-primary">Otvori lekciju →</span>
              </button>
            );
          })}
        </div>
      </div>

      <FormDialog open={lesson !== null} onOpenChange={(isOpen) => !isOpen && setOpen(null)} title={lesson?.title ?? ''} description={lesson?.summary}>
        {lesson && open !== null && (
          <div className="grid gap-4 text-sm">
            <ol className="grid gap-2 pl-5 [list-style:decimal]">
              {lesson.steps.map((step) => (
                <li key={step.text}>
                  {step.text}
                  {step.confirm && <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">potrebna potvrda</span>}
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" size="sm" disabled={open === 0} onClick={() => setOpen(open - 1)}>
                <ChevronLeftIcon aria-hidden /> Prethodna lekcija
              </Button>
              <Button size="sm" onClick={() => setOpen(null)}>
                Zatvori
              </Button>
              <Button variant="outline" size="sm" disabled={open === LEARNING_LESSONS.length - 1} onClick={() => setOpen(open + 1)}>
                Sljedeća lekcija <ChevronRightIcon aria-hidden />
              </Button>
            </div>
          </div>
        )}
      </FormDialog>
    </section>
  );
}
