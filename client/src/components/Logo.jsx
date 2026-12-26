import { Link } from 'react-router';

export function Logo() {
  return (
    <Link to="/" viewTransition className="group flex min-w-0 items-center gap-2.5" aria-label="Krikbuzz Live, home">
      <span aria-hidden="true" className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-bug">
        <span className="font-display text-lg font-bold leading-none text-white">K</span>
        <span className="absolute inset-x-0 bottom-0 flex h-[3px]">
          <span className="flex-1 bg-saffron" />
          <span className="flex-1 bg-white" />
          <span className="flex-1 bg-green" />
        </span>
      </span>
      <span className="font-display text-xl font-bold uppercase leading-none tracking-[0.04em] text-ink">
        Krikbuzz<span className="text-brand"> Live</span>
      </span>
    </Link>
  );
}
