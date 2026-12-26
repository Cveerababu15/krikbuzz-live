import { useState } from 'react';
import { cx } from '../../../lib/cx.js';
import { formatDecimal } from '../../../lib/format.js';
import { Notice } from '../../../components/StateMessages.jsx';
import { Skeleton } from '../../../components/Skeleton.jsx';
import { SectionHeading } from '../../../components/SectionHeading.jsx';

const TH = 'px-3 py-2 text-right font-display text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-muted first:text-left';
const TD = 'px-3 py-2.5 text-right tabular-nums first:text-left';

function BattingTable({ batting }) {
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[30rem] border-collapse text-sm">
        <caption className="sr-only">Batting</caption>
        <thead className="bg-surface-2">
          <tr>
            <th scope="col" className={TH}>Batter</th>
            <th scope="col" className={TH}>R</th>
            <th scope="col" className={TH}>B</th>
            <th scope="col" className={TH}>4s</th>
            <th scope="col" className={TH}>6s</th>
            <th scope="col" className={TH}>SR</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-surface">
          {batting.map((batter) => (
            <tr key={batter.name}>
              <th scope="row" className={cx(TD, 'font-normal')}>
                <span className="block font-semibold text-ink">{batter.name}</span>
                <span className={cx('block text-[0.8125rem]', batter.out ? 'text-muted' : 'font-semibold text-green-ink')}>
                  {batter.out ? batter.howOut : 'not out'}
                </span>
              </th>
              <td className={cx(TD, 'font-display text-base font-bold text-ink')}>{batter.runs}</td>
              <td className={TD}>{batter.balls}</td>
              <td className={TD}>{batter.fours}</td>
              <td className={TD}>{batter.sixes}</td>
              <td className={TD}>{batter.strikeRate === null ? '–' : formatDecimal(batter.strikeRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BowlingTable({ bowling }) {
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[30rem] border-collapse text-sm">
        <caption className="sr-only">Bowling</caption>
        <thead className="bg-surface-2">
          <tr>
            <th scope="col" className={TH}>Bowler</th>
            <th scope="col" className={TH}>O</th>
            <th scope="col" className={TH}>M</th>
            <th scope="col" className={TH}>R</th>
            <th scope="col" className={TH}>W</th>
            <th scope="col" className={TH}>Econ</th>
            <th scope="col" className={TH}>Wd/Nb</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-surface">
          {bowling.map((bowler) => (
            <tr key={bowler.name}>
              <th scope="row" className={cx(TD, 'font-semibold text-ink')}>{bowler.name}</th>
              <td className={TD}>{bowler.overs}</td>
              <td className={TD}>{bowler.maidens}</td>
              <td className={TD}>{bowler.runs}</td>
              <td className={cx(TD, 'font-display text-base font-bold text-ink')}>{bowler.wickets}</td>
              <td className={TD}>{bowler.economy === null ? '–' : formatDecimal(bowler.economy)}</td>
              <td className={TD}>
                {bowler.wides}/{bowler.noBalls}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InningsCard({ card, onReload }) {
  const { totals } = card;
  const extrasTotal = totals.extras.wides + totals.extras.noBalls + totals.extras.byes + totals.extras.legByes;
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 shadow-panel">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-muted">Innings {card.number} · bowling {card.bowlingTeam}</p>
          <p className="truncate font-display text-2xl font-bold uppercase tracking-wide text-ink">{card.battingTeam}</p>
        </div>
        <p className="font-display text-4xl font-bold tabular-nums text-ink">
          {totals.runs}/{totals.wickets} <span className="text-xl text-muted">({totals.overs})</span>
        </p>
      </div>

      {card.status === 'syncing' ? (
        <div className="grid gap-2" role="status">
          <p className="text-sm text-muted">Updating the scorecard with the latest balls…</p>
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : null}

      {card.status === 'inconsistent' ? (
        <Notice tone="warning">
          <p className="font-semibold">Player figures are hidden for this innings.</p>
          <p className="mt-1 text-ink-2">
            The ball-by-ball log loaded here doesn't add up to the official innings totals, so batting and bowling figures could be wrong. The team
            total above comes straight from the server.
          </p>
          <button type="button" onClick={onReload} className="mt-2 font-semibold text-brand hover:underline">
            Reload match data
          </button>
        </Notice>
      ) : null}

      {card.status === 'consistent' ? (
        <>
          <section className="grid gap-2.5" aria-labelledby={`batting-${card.number}`}>
            <SectionHeading as="h3" id={`batting-${card.number}`}>
              Batting
            </SectionHeading>
            {card.batting.length > 0 ? <BattingTable batting={card.batting} /> : <p className="text-sm text-muted">No balls bowled yet.</p>}
            <p className="text-sm text-ink-2">
              <span className="font-semibold">Extras {extrasTotal}</span>{' '}
              <span className="text-muted">
                (wd {totals.extras.wides}, nb {totals.extras.noBalls}, b {totals.extras.byes}, lb {totals.extras.legByes})
              </span>
            </p>
          </section>
          {card.fallOfWickets.length > 0 ? (
            <section className="grid gap-2.5" aria-labelledby={`fow-${card.number}`}>
              <SectionHeading as="h3" id={`fow-${card.number}`}>
                Fall of wickets
              </SectionHeading>
              <ol className="flex flex-wrap gap-2 text-sm">
                {card.fallOfWickets.map((wicket) => (
                  <li key={wicket.seq} className="rounded-md border border-line bg-surface px-2.5 py-1.5">
                    <span className="font-display font-bold tabular-nums text-ink">
                      {wicket.score}-{wicket.wicketNumber}
                    </span>{' '}
                    <span className="text-ink-2">{wicket.player}</span> <span className="text-muted">({wicket.over} ov)</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {card.bowling.length > 0 ? (
            <section className="grid gap-2.5" aria-labelledby={`bowling-${card.number}`}>
              <SectionHeading as="h3" id={`bowling-${card.number}`}>
                Bowling
              </SectionHeading>
              <BowlingTable bowling={card.bowling} />
            </section>
          ) : null}
          <p className="text-[0.8125rem] text-muted">
            Player figures are calculated from the ball-by-ball log and checked against the official innings totals.
          </p>
        </>
      ) : null}
    </div>
  );
}

export function ScorecardView({ scorecard, currentInnings, onReload }) {
  const [selected, setSelected] = useState(null);
  if (scorecard.length === 0) {
    return <p className="text-sm text-muted">The scorecard appears once the first ball is bowled.</p>;
  }
  const activeNumber = selected ?? Math.min(currentInnings ?? 1, scorecard.length);
  const card = scorecard.find((item) => item.number === activeNumber) ?? scorecard[0];

  return (
    <div className="grid gap-5">
      {scorecard.length > 1 ? (
        <div role="group" aria-label="Choose innings" className="inline-flex w-fit rounded-md border border-line-strong bg-surface p-0.5">
          {scorecard.map((item) => (
            <button
              key={item.number}
              type="button"
              aria-pressed={item.number === card.number}
              onClick={() => setSelected(item.number)}
              className={cx(
                'rounded-[5px] px-3.5 py-1.5 text-sm font-semibold',
                item.number === card.number ? 'bg-brand-fill text-on-brand' : 'text-ink-2 hover:bg-surface-2',
              )}
            >
              <span className="hidden xs:inline">{item.battingTeam}</span>
              <span className="xs:hidden">Innings {item.number}</span>
            </button>
          ))}
        </div>
      ) : null}
      <InningsCard card={card} onReload={onReload} />
    </div>
  );
}
