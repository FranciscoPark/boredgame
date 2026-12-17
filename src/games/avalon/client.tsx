import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import type { T } from '../../ui/i18n.ts';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Felt } from '../../ui/kit.tsx';
import { EVIL_COUNT, type Options, ROLE_ORDER, type Role, type View, rolesFor, sideOf } from './engine.ts';
import { useDockLog } from '../../ui/tableChat.tsx';
import { rulebook } from './rulebook.tsx';
import { text } from './text.ts';
import './styles.css';

const list = (names: string[]) => names.join(', ');

function Screen({ view: v, room, me, act, t }: GameScreenProps<View>) {
  const [team, setTeam] = useState<number[]>([]);
  const [target, setTarget] = useState<number | null>(null);
  // A new step starts with nothing selected.
  useEffect(() => {
    setTeam([]);
    setTarget(null);
  }, [v.phase, v.quest, v.attempt]);

  // The proposals and votes go to the table's dock (bottom right); a phone has no dock, so it keeps the History box.
  const feed = useMemo(() => {
    const nm = (i: number) => v.names[i] ?? '?';
    const lines = v.history.map((h, i) => ({
      id: i + 1,
      text: `${t('av.questN', { n: h.quest + 1 })} · ${t('av.proposalOf', { n: h.attempt, name: nm(h.leader) })} ${list(h.team.map(nm))} · ${t(h.approved ? 'av.approvedN' : 'av.rejectedN', { yes: h.votes.filter(Boolean).length, no: h.votes.filter((x) => !x).length })}`,
      hot: !h.approved || (me >= 0 && h.team.includes(me)),
    }));
    for (const [i, c] of (v.lady?.checks ?? []).entries()) lines.push({ id: 10000 + i, text: t('av.ladyPair', { by: nm(c.by), target: nm(c.target) }), hot: false });
    return { title: t('av.history'), lines };
  }, [v.history, v.names, v.lady, me, t]);
  const dock = useDockLog(feed);

  const playing = room.phase === 'playing';
  const mine = playing && me >= 0 && !!room.seats[me]?.pending;
  const size = v.teamSizes[v.quest];
  const name = (i: number) => v.names[i] ?? '?';
  const leaderPicks = v.phase === 'propose' && mine;
  const targetPicks = (v.phase === 'lady' || v.phase === 'assassin') && mine;

  const canTarget = (i: number) =>
    v.phase === 'lady' ? i !== me && !v.lady?.held.includes(i) : v.phase === 'assassin' ? !v.evilSeats?.includes(i) : false;
  const tap = (i: number) => {
    if (leaderPicks) setTeam((tm) => (tm.includes(i) ? tm.filter((x) => x !== i) : tm.length < size ? [...tm, i] : tm));
    else if (targetPicks && canTarget(i)) setTarget((x) => (x === i ? null : i));
  };

  return (
    <div className="av" data-testid="av" data-phase={v.phase} data-quest={v.quest} data-attempt={v.attempt}>
      <Track v={v} t={t} />
      <Felt label={t('av.table')}>
        <Prompt v={v} me={me} mine={mine} t={t} name={name} />
        <ol className="av-seats" aria-label={t('av.players')} style={{ '--cols': v.names.length <= 5 ? v.names.length : Math.ceil(v.names.length / 2) } as CSSProperties}>
          {v.names.map((n, i) => (
            <SeatTile key={i} v={v} seat={i} me={me} t={t} chosen={leaderPicks ? team.includes(i) : targetPicks && target === i} selectable={leaderPicks || (targetPicks && canTarget(i))} onTap={() => tap(i)} label={n} />
          ))}
        </ol>
        {v.phase === 'questReveal' && v.shownCards && (
          <div className="av-cards" aria-label={t('av.questCards')} data-testid="av-shown">
            {v.shownCards.map((c, i) => (
              <span key={i} className={`av-qcard ${c ? 'ok' : 'no'}`}>
                {t(c ? 'av.card.success' : 'av.card.fail')}
              </span>
            ))}
          </div>
        )}
        {playing && <Controls v={v} me={me} mine={mine} act={act} t={t} team={team} target={target} name={name} />}
      </Felt>
      {/* Wide screens: the role card has the column beside the table (the log and chat are the dock's pills); a phone keeps the History box. */}
      <div className="av-aside">
        {me >= 0 && v.myRole && <RolePanel v={v} t={t} name={name} />}
        {!dock && <History v={v} t={t} name={name} />}
      </div>
    </div>
  );
}

/** The five quests and the rejection count. */
function Track({ v, t }: { v: View; t: T }) {
  const live = v.phase !== 'done' && v.phase !== 'assassin';
  return (
    <section className="av-track" aria-label={t('av.quests')}>
      <ol className="av-quests">
        {v.teamSizes.map((size, q) => {
          const r = v.quests[q];
          const state = r ? (r.success ? 'ok' : 'no') : q === v.quest && live ? 'now' : '';
          return (
            <li key={q} className={`av-quest ${state}`} data-testid={`av-quest-${q}`} data-result={r ? (r.success ? 'success' : 'fail') : ''}>
              <span className="av-quest-n">{t('av.questN', { n: q + 1 })}</span>
              <b className="av-quest-size">{size}</b>
              <span className="av-quest-sub">
                {r ? t(r.success ? 'av.success' : 'av.fail') : v.failsNeeded[q] > 1 ? t('av.twoFails') : t('av.people', { count: size })}
              </span>
              {r && <span className="av-quest-sub">{t('av.failCards', { count: r.fails })}</span>}
            </li>
          );
        })}
      </ol>
      {live && (
      <div className="av-rejects" data-testid="av-rejects">
        <span className="av-rejects-label">{t('av.proposal', { n: v.attempt })}</span>
        <ol className="av-pips" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((k) => (
            <li key={k} className={`${k < v.attempt ? 'used' : k === v.attempt ? 'now' : ''} ${k === 5 ? 'last' : ''}`} />
          ))}
        </ol>
        {v.attempt === 5 && <span className="av-warn">{t('av.lastProposal')}</span>}
      </div>
      )}
    </section>
  );
}

/** What happens now, in one sentence, with who it waits for. */
function Prompt({ v, me, mine, t, name }: { v: View; me: number; mine: boolean; t: T; name: (i: number) => string }) {
  const size = v.teamSizes[v.quest];
  const last = v.history.at(-1);
  const q = v.quest + 1;
  let head: string;
  let sub: string | null = null;
  switch (v.phase) {
    case 'night':
      head = mine ? t('av.p.night') : t('av.p.nightWait');
      sub = t('av.p.nightSub');
      break;
    case 'propose':
      head = mine ? t('av.p.propose', { size, q }) : t('av.p.proposeWait', { name: name(v.leader), size, q });
      sub = v.failsNeeded[v.quest] > 1 ? t('av.p.twoFailsSub') : null;
      break;
    case 'vote':
      head = mine ? t('av.p.vote', { name: name(v.leader) }) : v.myVote !== null ? t(v.myVote ? 'av.p.votedYes' : 'av.p.votedNo') : t('av.p.voteWait');
      sub = t('av.p.team', { names: list(v.team.map(name)) });
      break;
    case 'voteReveal': {
      const yes = last ? last.votes.filter(Boolean).length : 0;
      const no = last ? last.votes.length - yes : 0;
      head = t(last?.approved ? 'av.p.approved' : 'av.p.rejected', { yes, no });
      sub = last?.approved ? t('av.p.goQuest') : v.attempt >= 5 ? t('av.p.fifth') : t('av.p.nextLeader', { name: name((v.leader + 1) % v.names.length) });
      break;
    }
    case 'quest':
      head = mine ? t('av.p.quest') : v.team.includes(me) ? t('av.p.questDone') : t('av.p.questWait', { names: list(v.team.map(name)) });
      sub = v.failsNeeded[v.quest] > 1 ? t('av.p.twoFailsSub') : null;
      break;
    case 'questReveal': {
      const r = v.quests[v.quest];
      head = t(r?.success ? 'av.p.questOk' : 'av.p.questNo', { q, count: r?.fails ?? 0 });
      break;
    }
    case 'lady':
      head = mine ? t('av.p.lady') : t('av.p.ladyWait', { name: name(v.lady?.holder ?? 0) });
      sub = t('av.p.ladySub');
      break;
    case 'assassin':
      head = mine ? t('av.p.assassin') : t('av.p.assassinWait', { name: name(v.assassin ?? 0) });
      sub = t('av.p.assassinSub');
      break;
    default:
      head = t(v.winner === 'good' ? 'av.win.good' : 'av.win.evil');
      sub = v.reason ? t(`av.why.${v.reason}`, { name: v.assassinTarget !== null ? name(v.assassinTarget) : '' }) : null;
  }
  return (
    <div className={`av-prompt ${mine ? 'mine' : ''} ${v.phase === 'done' ? `over ${v.winner}` : ''}`} data-testid="av-prompt">
      <p className="av-head">{head}</p>
      {sub && <p className="av-sub">{sub}</p>}
    </div>
  );
}

function SeatTile({ v, seat, me, t, chosen, selectable, onTap, label }: { v: View; seat: number; me: number; t: T; chosen: boolean; selectable: boolean; onTap: () => void; label: string }) {
  const tags: { key: string; text: string; tone?: 'good' | 'bad' | 'note' }[] = [];
  if (seat === v.leader && v.phase !== 'done' && v.phase !== 'assassin') tags.push({ key: 'lead', text: t('av.tag.leader'), tone: 'note' });
  if (v.lady?.holder === seat && v.phase !== 'done') tags.push({ key: 'lady', text: t('av.tag.lady') });
  // What this player knows about the seat.
  if (v.roles) tags.push({ key: 'role', text: t(`av.role.${v.roles[seat]}`), tone: sideOf(v.roles[seat]) === 'evil' ? 'bad' : 'good' });
  else if (v.evilSeats?.includes(seat)) tags.push({ key: 'evil', text: seat === v.assassin ? t('av.role.assassin') : t('av.tag.evil'), tone: 'bad' });
  else {
    const k = v.known.find((x) => x.seat === seat);
    if (k) tags.push({ key: 'known', text: t(`av.mark.${k.mark}`), tone: k.mark === 'evil' ? 'bad' : 'note' });
    const c = v.myChecks.find((x) => x.target === seat);
    if (c) tags.push({ key: 'check', text: t(c.evil ? 'av.tag.ladyEvil' : 'av.tag.ladyGood'), tone: c.evil ? 'bad' : 'good' });
  }
  // Vote: who has voted while it is open, how everyone voted once it is shown.
  const last = v.history.at(-1);
  let vote: { text: string; tone: string } | null = null;
  if (v.phase === 'vote') vote = { text: v.voted[seat] ? t('av.voted') : t('av.voting'), tone: v.voted[seat] ? 'done' : 'wait' };
  else if (v.phase === 'quest' && v.team.includes(seat)) vote = { text: v.played[seat] ? t('av.played') : t('av.playing'), tone: v.played[seat] ? 'done' : 'wait' };
  else if (last && v.phase === 'voteReveal') vote = { text: t(last.votes[seat] ? 'av.approve' : 'av.reject'), tone: last.votes[seat] ? 'yes' : 'no' };
  const onTeam = v.team.includes(seat) && !['propose', 'lady', 'assassin', 'done', 'night'].includes(v.phase);
  const cls = `av-seat ${chosen ? 'chosen' : ''} ${onTeam ? 'team' : ''} ${seat === me ? 'me' : ''} ${v.assassinTarget === seat ? 'target' : ''}`;
  const body = (
    <>
      <span className="av-dot" data-seat={seat % 8} aria-hidden="true">
        {label.slice(0, 1).toUpperCase()}
      </span>
      <span className="av-seat-name">
        {label}
        {seat === me && <span className="av-you"> ({t('lobby.you')})</span>}
      </span>
      {(tags.length > 0 || onTeam) && (
        <span className="av-tags">
          {onTeam && <span className="av-tag team">{t('av.tag.team')}</span>}
          {tags.map((x) => (
            <span key={x.key} className={`av-tag ${x.tone ?? ''}`}>
              {x.text}
            </span>
          ))}
        </span>
      )}
      {vote && <span className={`av-vote ${vote.tone}`}>{vote.text}</span>}
    </>
  );
  return (
    <li>
      {selectable ? (
        <button type="button" className={cls} aria-pressed={chosen} onClick={onTap} data-testid={`av-seat-${seat}`}>
          {body}
        </button>
      ) : (
        <div className={cls} data-testid={`av-seat-${seat}`}>
          {body}
        </div>
      )}
    </li>
  );
}

function Controls({ v, me, mine, act, t, team, target, name }: { v: View; me: number; mine: boolean; act: (a: unknown) => void; t: T; team: number[]; target: number | null; name: (i: number) => string }) {
  if (!mine) return null;
  const size = v.teamSizes[v.quest];
  const good = v.myRole ? sideOf(v.myRole) === 'good' : true;
  switch (v.phase) {
    case 'night':
      return (
        <div className="av-actions" data-decision="mine">
          <button className="primary big" onClick={() => act({ type: 'seen' })} data-testid="av-seen">
            {t('av.seen')}
          </button>
        </div>
      );
    case 'propose':
      return (
        <div className="av-actions" data-decision="mine">
          <button className="primary big" disabled={team.length !== size} onClick={() => act({ type: 'propose', team })} data-testid="av-propose">
            {t('av.sendTeam', { n: team.length, size })}
          </button>
          <span className="hint">{team.length ? t('av.p.team', { names: list([...team].sort((a, b) => a - b).map(name)) }) : t('av.pickHint')}</span>
        </div>
      );
    case 'vote':
      return (
        <div className="av-actions" data-decision="mine">
          <button className="big av-yes" onClick={() => act({ type: 'vote', approve: true })} data-testid="av-approve">
            {t('av.approve')}
          </button>
          <button className="big av-no" onClick={() => act({ type: 'vote', approve: false })} data-testid="av-reject">
            {t('av.reject')}
          </button>
          <span className="hint">{t('av.voteHint')}</span>
        </div>
      );
    case 'quest':
      return (
        <div className="av-actions" data-decision="mine">
          <button className="big av-yes" onClick={() => act({ type: 'quest', success: true })} data-testid="av-success">
            {t('av.card.success')}
          </button>
          <button className="big av-no" disabled={good} onClick={() => act({ type: 'quest', success: false })} data-testid="av-fail">
            {t('av.card.fail')}
          </button>
          <span className="hint">{good ? t('av.goodMustSucceed') : t('av.evilMayFail')}</span>
        </div>
      );
    case 'lady':
    case 'assassin':
      return (
        <div className="av-actions" data-decision="mine">
          <button
            className="primary big"
            disabled={target === null}
            onClick={() => act(v.phase === 'lady' ? { type: 'lady', target } : { type: 'assassinate', target })}
            data-testid={v.phase === 'lady' ? 'av-lady-go' : 'av-assassinate'}
          >
            {target === null ? t(v.phase === 'lady' ? 'av.ladyPick' : 'av.assassinPick') : t(v.phase === 'lady' ? 'av.ladyGo' : 'av.assassinGo', { name: name(target) })}
          </button>
          {me >= 0 && <span className="hint">{t(v.phase === 'lady' ? 'av.ladyHint' : 'av.assassinHint')}</span>}
        </div>
      );
    default:
      return null;
  }
}

/** The player's own role card and everything it lets them know. */
function RolePanel({ v, t, name }: { v: View; t: T; name: (i: number) => string }) {
  const [hidden, setHidden] = useState(false);
  const role = v.myRole!;
  const side = sideOf(role);
  const byMark = (mark: string) => v.known.filter((k) => k.mark === mark).map((k) => name(k.seat));
  const lines: string[] = [];
  if (byMark('evil').length) lines.push(t(role === 'merlin' ? 'av.know.merlin' : 'av.know.evil', { names: list(byMark('evil')) }));
  if (byMark('merlin-or-morgana').length) lines.push(t('av.know.percival2', { names: list(byMark('merlin-or-morgana')) }));
  if (byMark('merlin').length) lines.push(t('av.know.percival1', { names: list(byMark('merlin')) }));
  if (!v.known.length) lines.push(t(role === 'oberon' ? 'av.know.oberon' : 'av.know.none'));
  for (const c of v.myChecks) lines.push(t(c.evil ? 'av.know.ladyEvil' : 'av.know.ladyGood', { name: name(c.target) }));
  return (
    <section className={`av-role ${hidden ? 'hidden' : side}`} aria-label={t('av.yourRole')} data-testid="av-role">
      <div className="av-role-head">
        <h2 className="av-role-title">{hidden ? t('av.roleHidden') : t('av.youAre', { role: t(`av.role.${role}`) })}</h2>
        {!hidden && <span className={`av-side ${side}`}>{t(`av.side.${side}`)}</span>}
        <button className="ghost-btn small" onClick={() => setHidden((h) => !h)} aria-pressed={hidden} data-testid="av-hide">
          {t(hidden ? 'av.show' : 'av.hide')}
        </button>
      </div>
      {!hidden && (
        <>
          <p className="av-role-what">{t(`av.about.${role}`)}</p>
          <ul className="av-know">
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </>
      )}
      <p className="hint av-cast">{t('av.cast', { roles: castLine(v.cast, t) })}</p>
    </section>
  );
}

function castLine(cast: Role[], t: T): string {
  return ROLE_ORDER.filter((r) => cast.includes(r))
    .map((r) => {
      const c = cast.filter((x) => x === r).length;
      return c > 1 ? t('av.many', { role: t(`av.role.${r}`), count: c }) : t(`av.role.${r}`);
    })
    .join(', ');
}

/** Every proposal and vote so far, newest first, grouped by quest. */
function History({ v, t, name }: { v: View; t: T; name: (i: number) => string }) {
  if (!v.history.length && !v.lady?.checks.length) return null;
  const quests = [...new Set(v.history.map((h) => h.quest))].sort((a, b) => b - a);
  return (
    <section className="av-history" aria-labelledby="av-history-head" data-testid="av-history">
      <h2 id="av-history-head">{t('av.history')}</h2>
      {quests.map((q) => {
        const r = v.quests[q];
        const props = v.history.filter((h) => h.quest === q).reverse();
        return (
          <div key={q} className="av-hq">
            <h3>
              {t('av.questN', { n: q + 1 })}
              {r && <span className={`av-tag ${r.success ? 'good' : 'bad'}`}>{t(r.success ? 'av.success' : 'av.fail')} · {t('av.failCards', { count: r.fails })}</span>}
            </h3>
            <ol className="av-props">
              {props.map((h) => {
                const yes = h.votes.flatMap((x, i) => (x ? [name(i)] : []));
                const no = h.votes.flatMap((x, i) => (x ? [] : [name(i)]));
                return (
                  <li key={h.attempt} className={h.approved ? 'approved' : 'rejected'} data-testid={`av-prop-${q}-${h.attempt}`}>
                    <p className="av-prop-line">
                      <b>{t('av.proposalOf', { n: h.attempt, name: name(h.leader) })}</b> <span>{list(h.team.map(name))}</span>{' '}
                      <span className={`av-tag ${h.approved ? 'good' : 'bad'}`}>{t(h.approved ? 'av.approvedN' : 'av.rejectedN', { yes: yes.length, no: no.length })}</span>
                    </p>
                    <p className="av-prop-votes">
                      <span>
                        {t('av.approve')}: {yes.length ? list(yes) : t('av.nobody')}
                      </span>
                      <span>
                        {t('av.reject')}: {no.length ? list(no) : t('av.nobody')}
                      </span>
                    </p>
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
      {v.lady && v.lady.checks.length > 0 && (
        <p className="hint" data-testid="av-lady-log">
          {t('av.ladyLog', { list: list(v.lady.checks.map((c) => t('av.ladyPair', { by: name(c.by), target: name(c.target) }))) })}
        </p>
      )}
    </section>
  );
}

const SPECIALS = ['percival', 'morgana', 'mordred', 'oberon'] as const;

function OptionsForm({ options, disabled, set, t, players }: GameOptionsProps<Options>) {
  const n = Math.min(10, Math.max(5, players));
  const cast = rolesFor(n, options);
  const left = (['morgana', 'mordred', 'oberon'] as const).filter((r) => options[r] && !cast.includes(r));
  return (
    <fieldset className="field av-options" disabled={disabled}>
      <legend>{t('av.opt.roles')}</legend>
      {SPECIALS.map((r) => (
        <label key={r} className="check-row">
          <input type="checkbox" checked={options[r]} disabled={disabled} onChange={(e) => set({ [r]: e.target.checked })} data-testid={`av-opt-${r}`} />
          <span>
            <b>{t(`av.role.${r}`)}</b> <span className="hint">{t(`av.opt.${r}`)}</span>
          </span>
        </label>
      ))}
      <label className="check-row">
        <input type="checkbox" checked={options.lady} disabled={disabled} onChange={(e) => set({ lady: e.target.checked })} data-testid="av-opt-lady" />
        <span>
          <b>{t('av.lady')}</b> <span className="hint">{t('av.opt.lady')}</span>
        </span>
      </label>
      <p className="hint" data-testid="av-opt-cast">
        {t('av.opt.cast', { n, good: n - EVIL_COUNT[n], evil: EVIL_COUNT[n], roles: castLine(cast, t) })}
      </p>
      {left.length > 0 && <p className="hint bad">{t('av.opt.left', { roles: list(left.map((r) => t(`av.role.${r}`))) })}</p>}
    </fieldset>
  );
}

export default defineGame<View, Options>({
  dock: true,
  // The engine draws the first leader; the leader then passes round the table.
  Screen,
  Options: OptionsForm,
  rulebook,
  text,
  resultNote: (result, seat, t) => {
    const note = result.standings.find((s) => s.seat === seat)?.note;
    return note ? t(`av.role.${note}`) : null;
  },
});
