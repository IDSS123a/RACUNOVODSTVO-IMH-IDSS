import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Last line of defence (Director, 2026-11-28: „sve je nestalo. Pojavio se samo čisti bijeli ekran“): an error while
 * drawing the screen no longer leaves a blank window. The operator sees what happened, the technical message (for a
 * screenshot), and a button that reloads the application. Saved data is never affected: every save is already
 * finished or refused by the backend before the screen is drawn again.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${new Date().toISOString()}] screen error: ${error.message}`, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="mx-auto grid max-w-2xl gap-4 p-8">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <AlertTriangleIcon aria-hidden className="size-5 text-destructive" /> Prikaz se nije mogao nacrtati
        </p>
        <p className="text-sm">
          Podaci su sačuvani: svaka izmjena je završena ili odbijena prije ovog ekrana. Kliknite „Ponovo učitaj aplikaciju“ i nastavite. Ako se ovo ponovi, napravite snimak ovog ekrana.
        </p>
        <pre className="overflow-x-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">{error.message}</pre>
        <div>
          <Button onClick={() => window.location.reload()}>Ponovo učitaj aplikaciju</Button>
        </div>
      </div>
    );
  }
}
