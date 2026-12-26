import { useId, useState } from 'react';
import { Button } from '../../components/Button.jsx';
import { Notice } from '../../components/StateMessages.jsx';
import { LiveDot } from '../../components/LiveDot.jsx';
import { cx } from '../../lib/cx.js';
import { BUCKETS, POINTS, SELECTABLE_OVERS, bucketLabel, predictionWindow } from './predictionRules.js';

const CLOSED_TEXT = {
  notLive: 'Predictions open while the match is live.',
  completed: 'This match has finished. Predictions open again when the next playthrough starts.',
  inningsBreak: 'No overs are open right now. Predictions reopen with the next innings.',
  syncing: 'Updating the scoreboard…',
};

function OptionCard({ name, value, checked, onChange, title, subtitle, disabled }) {
  return (
    <label
      className={cx(
        'flex min-w-0 cursor-pointer flex-col rounded-md border px-3 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/50',
        checked ? 'border-brand bg-brand-soft' : 'border-line-strong bg-surface hover:bg-surface-2',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} disabled={disabled} className="sr-only" />
      <span className="font-display text-xl font-bold leading-none text-ink">{title}</span>
      {subtitle ? <span className="mt-1 text-[0.8125rem] text-muted">{subtitle}</span> : null}
    </label>
  );
}

// Pick an open over and a runs bucket. Uses real radio buttons (keyboard and
// screen-reader friendly). If the chosen over starts while the fan is
// deciding, the form says so and moves to the next open over.
export function PredictionPanel({ summary, balls, predictions }) {
  const formId = useId();
  const predictionState = predictionWindow(summary, balls);
  const { mine, submitState, submit } = predictions;
  const [chosenOver, setChosenOver] = useState(null);
  const [bucket, setBucket] = useState(null);

  const selectable = predictionState.openOvers.slice(0, SELECTABLE_OVERS);
  const locked = chosenOver !== null && !predictionState.openOvers.includes(chosenOver);
  const over = !locked && chosenOver !== null ? chosenOver : (selectable[0] ?? null);
  const existing = mine.predictions.find((prediction) => prediction.innings === predictionState.innings && prediction.over === over && prediction.cycle === (mine.cycle ?? summary.cycle));

  if (predictionState.status !== 'open') {
    return (
      <section aria-labelledby={`${formId}-title`} className="rounded-lg border border-line bg-surface p-4 shadow-panel">
        <h3 id={`${formId}-title`} className="font-display text-lg font-semibold uppercase tracking-wide text-ink">
          Predict an over
        </h3>
        <p className="mt-2 text-sm text-muted">{CLOSED_TEXT[predictionState.status]}</p>
      </section>
    );
  }

  const onSubmit = async (event) => {
    event.preventDefault();
    if (over === null || !bucket || existing || submitState.submitting) return;
    const ok = await submit({ innings: predictionState.innings, over, bucket });
    if (ok) setBucket(null);
  };

  const error = submitState.error && submitState.error.over === over ? submitState.error : submitState.error?.kind === 'closed' ? submitState.error : null;

  return (
    <section aria-labelledby={`${formId}-title`} className="rounded-lg border border-line bg-surface p-4 shadow-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${formId}-title`} className="font-display text-lg font-semibold uppercase tracking-wide text-ink">
          Predict an over
        </h3>
        <p className="text-[0.8125rem] text-muted">
          Exact bucket {POINTS.exact} pts · neighbouring {POINTS.adjacent} pts
        </p>
      </div>
      <p className="mt-1 text-sm text-ink-2">How many runs will the over produce, extras included? Innings {predictionState.innings}.</p>

      {locked ? (
        <Notice tone="warning" role="status" className="mt-3">
          <span className="inline-flex items-center gap-2">
            <LiveDot tone="saffron" pulse={false} />
            Over {chosenOver + 1} has started, so it's closed. Showing over {over + 1} instead.
          </span>
        </Notice>
      ) : null}

      <form onSubmit={onSubmit} className="mt-4 grid gap-4" noValidate>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold text-ink-2">Over</legend>
          <div className="grid grid-cols-3 gap-2">
            {selectable.map((value, index) => (
              <OptionCard
                key={value}
                name={`${formId}-over`}
                value={value}
                checked={over === value}
                onChange={() => setChosenOver(value)}
                title={`Over ${value + 1}`}
                subtitle={index === 0 ? 'Next' : null}
              />
            ))}
          </div>
        </fieldset>

        {existing ? (
          <Notice tone="success" role="status">
            Your pick for over {over + 1}: <strong>{bucketLabel(existing.bucket)}</strong> runs. Choose another over to predict again.
          </Notice>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-semibold text-ink-2">Runs in over {over + 1}</legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((option) => (
                <OptionCard
                  key={option.value}
                  name={`${formId}-bucket`}
                  value={option.value}
                  checked={bucket === option.value}
                  onChange={() => {
                    // Pin the over being looked at, so if it starts before
                    // submitting the form says so instead of moving silently.
                    setChosenOver(over);
                    setBucket(option.value);
                  }}
                  title={option.label}
                  subtitle={option.description}
                />
              ))}
            </div>
          </fieldset>
        )}

        {error ? (
          <p role="alert" className="rounded-md border border-wicket/40 bg-wicket-soft px-3 py-2 text-sm text-ink">
            {error.message}
          </p>
        ) : null}
        {submitState.lastSubmitted && !error ? (
          <p role="status" className="text-sm font-semibold text-green-ink">
            Saved: over {submitState.lastSubmitted.over + 1}, {bucketLabel(submitState.lastSubmitted.bucket)} runs.
          </p>
        ) : null}

        {existing ? null : (
          <Button type="submit" disabled={!bucket} loading={submitState.submitting} loadingLabel="Saving…" className="justify-self-start">
            Predict over {over + 1}
          </Button>
        )}
      </form>
    </section>
  );
}
