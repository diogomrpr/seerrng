import Button from '@app/components/Common/Button';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import {
  CompactSelect,
  getFilterToggleButtonClass,
} from '@app/components/Discover/FilterPanel/CompactFilterSelect';
import globalMessages from '@app/i18n/globalMessages';
import {
  inspectHistory,
  parseHistory,
  type ImportProvider,
} from '@app/utils/streamingImport';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import { importBatches, type ImportTotals } from './importBatches';
import messages from './messages';
import StreamingAccount from './StreamingAccount';

const sources = {
  prime: {
    name: 'Prime Video',
    help: messages.importPrimeTip,
    url: 'https://www.amazon.es/hz/privacy-central/data-requests/preview.html',
    format: 'Title,Playback Start Datetime (UTC),Seconds Viewed,Profile ID',
  },
  hbo: {
    name: 'HBO Max',
    help: messages.importHboTip,
    url: 'https://help.hbomax.com/pt-pt/answer/detail/000002542',
    format: 'Profile,Title,Date,Season,Episode',
  },
};
type Props = {
  userId: number;
  today: string;
  timeZone: string;
  busy: boolean;
  onWrite: (action: () => Promise<unknown>) => Promise<void>;
  onHistory: () => void;
};
type Selected = ReturnType<typeof inspectHistory> & { text: string };
type Preview = ReturnType<typeof parseHistory>;

export default function StreamingImport(props: Props) {
  const intl = useIntl();
  const [provider, setProvider] = useState<ImportProvider>('prime');
  return (
    <section
      className="app-card-main card-layout refreshed-card-surface card-stack"
      id="streaming"
    >
      <h2 className="page-heading">
        {intl.formatMessage(messages.importTitle)}
      </h2>
      <div className="app-filter-row">
        {(['prime', 'hbo'] as const).map((id) => (
          <button
            key={id}
            type="button"
            className={getFilterToggleButtonClass(provider === id)}
            aria-pressed={provider === id}
            disabled={props.busy}
            onClick={() => setProvider(id)}
          >
            {sources[id].name}
          </button>
        ))}
      </div>
      <StreamingAccount
        key={'account-' + provider}
        provider={provider}
        {...props}
      />
      <HistoryFile key={provider} provider={provider} {...props} />
    </section>
  );
}

function HistoryFile({
  provider,
  userId,
  today,
  timeZone,
  busy,
  onWrite,
  onHistory,
}: Props & { provider: ImportProvider }) {
  const intl = useIntl();
  const { formatMessage: t } = intl;
  const source = sources[provider];
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const fileVersion = useRef(0);
  const [selected, setSelected] = useState<Selected>();
  const [profile, setProfile] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [issue, setIssue] = useState<'invalid' | 'interrupted' | 'empty'>();
  const [progress, setProgress] = useState<{
    done: number;
    waiting: boolean;
  }>();
  const [totals, setTotals] = useState<ImportTotals>();
  const [stopped, setStopped] = useState<{ done: number; total: number }>();

  useEffect(
    () => () => {
      fileVersion.current++;
      request.current?.abort();
    },
    []
  );
  function clear() {
    fileVersion.current++;
    setSelected(undefined);
    setPreview(undefined);
    setProfile('');
    setIssue(undefined);
    setTotals(undefined);
    setStopped(undefined);
  }
  async function load(file: File) {
    clear();
    const version = fileVersion.current;
    try {
      if (file.size > 5 * 1024 * 1024 || !file.size) throw new Error();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer()
      );
      if (version !== fileVersion.current) return;
      const info = inspectHistory(provider, text);
      setSelected({ ...info, text });
    } catch {
      if (version === fileVersion.current) setIssue('invalid');
    }
  }
  function review(name: string) {
    if (!selected || busy) return;
    setProfile(name);
    setPreview(undefined);
    setIssue(undefined);
    setStopped(undefined);
    setTotals(undefined);
    if (selected.hasProfileColumn && !name) return;
    try {
      const data = parseHistory(
        provider,
        selected.text,
        name || undefined,
        !selected.hasProfileColumn,
        today
      );
      if (!data.records.length) setIssue('empty');
      else setPreview(data);
    } catch {
      setIssue('invalid');
    }
  }
  function send() {
    if (!preview || busy || request.current) return;
    void onWrite(async () => {
      const controller = new AbortController();
      request.current = controller;
      setProgress({ done: 0, waiting: false });
      setIssue(undefined);
      setStopped(undefined);
      try {
        const result = await importBatches(
          provider,
          preview.records,
          userId,
          controller.signal,
          (done, waiting) => setProgress({ done, waiting })
        );
        if (result.done === preview.records.length) {
          clear();
          setTotals(result.totals);
        } else setStopped({ done: result.done, total: preview.records.length });
      } catch {
        setIssue('interrupted');
      } finally {
        request.current = null;
        setProgress(undefined);
      }
    });
  }
  const pick = t(
    selected || totals ? messages.importAgain : messages.importCsv
  );
  return (
    <>
      {issue && (
        <PageErrorMessage
          title={t(
            issue === 'empty'
              ? messages.importEmpty
              : issue === 'invalid'
                ? messages.importInvalid
                : messages.importRetry
          )}
          severity={issue === 'empty' ? 'empty' : 'error'}
          description={
            issue === 'empty'
              ? undefined
              : t(
                  issue === 'invalid'
                    ? messages.importInvalidHelp
                    : messages.importPartial
                )
          }
        />
      )}
      <p className="card-body-text">{t(source.help)}</p>
      <div className="app-action-row" data-action-placement="leading">
        <Button
          as="a"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t(messages.importSource)}
        </Button>
        <input
          ref={input}
          hidden
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          aria-label={pick}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file && !busy) void load(file);
          }}
        />
        <Button
          type="button"
          buttonType={selected ? 'default' : 'primary'}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {pick}
        </Button>
      </div>
      <details>
        <summary className="card-table-heading">
          {t(messages.importFormat)}
        </summary>
        <p className="card-body-text">{t(messages.importGuide)}</p>
        <p className="card-subheading">{source.format.split(',').join(', ')}</p>
      </details>
      {!totals && <p className="card-subheading">{t(messages.importNote)}</p>}
      {selected && !progress && (
        <div className="app-action-row" data-action-placement="leading">
          {selected.hasProfileColumn ? (
            <CompactSelect
              label={t(messages.importProfile)}
              value={profile}
              onChange={review}
              options={[
                { value: '', label: t(messages.importPick) },
                ...selected.profiles.map((value) => ({ value, label: value })),
              ]}
            />
          ) : (
            !preview && (
              <>
                <span className="card-body-text">
                  {t(messages.importMissing)}
                </span>
                <Button
                  type="button"
                  onClick={() => review('')}
                  disabled={busy}
                >
                  {t(messages.importConfirm)}
                </Button>
              </>
            )
          )}
          <Button type="button" onClick={clear} disabled={busy}>
            {t(globalMessages.cancel)}
          </Button>
        </div>
      )}
      {preview && !progress && (
        <>
          <h3 className="card-title">{t(messages.importReview)}</h3>
          <p className="card-subheading">{t(messages.importPreview)}</p>
          <ol className="card-list">
            {preview.records
              .slice(0, 5)
              .map(({ media, observedOn, observedAt }, index) => (
                <li className="card-body-text" key={index}>
                  <time dateTime={observedAt ?? observedOn}>
                    {intl.formatDate(observedAt ?? observedOn, {
                      timeZone: observedAt ? timeZone : 'UTC',
                      dateStyle: 'medium',
                      timeStyle: observedAt ? 'short' : undefined,
                    })}
                  </time>
                  {' · '}
                  {media.title}
                  {media.season &&
                    ' · ' +
                      (media.episode
                        ? t(messages.episode, {
                            season: media.season,
                            episode: media.episode,
                          })
                        : t(messages.season, { season: media.season }) +
                          ' · ' +
                          media.episodeTitle)}
                </li>
              ))}
          </ol>
          <p className="card-subheading">
            {t(messages.importSummary, {
              count: preview.records.length,
              skipped: preview.skipped,
            })}
          </p>
          {stopped && (
            <p role="status" className="card-body-text">
              {t(messages.importStopped, stopped)}
            </p>
          )}
          <div className="app-action-row" data-action-placement="leading">
            <Button
              type="button"
              buttonType="primary"
              disabled={busy}
              onClick={send}
            >
              {t(messages.importNow, { count: preview.records.length })}
            </Button>
          </div>
        </>
      )}
      {progress && preview && (
        <div className="app-action-row" data-action-placement="leading">
          <span className="card-table-value" role="status">
            {t(messages.importStatus, {
              done: progress.done,
              total: preview.records.length,
            })}
            {progress.waiting && ' · ' + t(messages.importWait)}
          </span>
          <Button type="button" onClick={() => request.current?.abort()}>
            {t(messages.importStop)}
          </Button>
        </div>
      )}
      {totals && (
        <>
          <p className="card-body-text" role="status">
            {t(messages.importDone, totals)}
          </p>
          <div className="app-action-row" data-action-placement="leading">
            <Button type="button" onClick={onHistory}>
              {t(messages.importSee)}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
