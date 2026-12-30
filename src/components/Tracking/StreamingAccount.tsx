import Button from '@app/components/Common/Button';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import { CompactSelect } from '@app/components/Discover/FilterPanel/CompactFilterSelect';
import globalMessages from '@app/i18n/globalMessages';
import type { ImportProvider } from '@app/utils/streamingImport';
import type RFB from '@novnc/novnc';
import axios from 'axios';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import messages from './messages';

type Issue = 'busy' | 'profile' | 'signin' | 'unavailable';
type Summary = {
  enabled?: boolean;
  canAuthenticate?: boolean;
  csrf?: string;
  linked: boolean;
  issue?: Issue;
  lastSync?: string;
  nextSync?: string;
  intervalHours?: number;
  imported?: number;
  skipped?: number;
};
type Setup = { id: string; ticket: string };

interface Props {
  userId: number;
  provider: ImportProvider;
  timeZone: string;
  busy: boolean;
  onWrite: (fn: () => Promise<unknown>) => Promise<void>;
}

const issues = {
  busy: messages.browserBusy,
  profile: messages.browserProfileError,
  signin: messages.browserSignin,
  unavailable: messages.browserUnavailable,
};

export default function StreamingAccount({
  userId,
  provider,
  timeZone,
  busy,
  onWrite,
}: Props) {
  const intl = useIntl();
  const t = intl.formatMessage;
  const [info, setInfo] = useState<Summary>();
  const [setup, setSetup] = useState<Setup>();
  const [connected, setConnected] = useState(false);
  const [profile, setProfile] = useState('');
  const [titles, setTitles] = useState('');
  const series = titles
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean);
  const invalid =
    series.length > 10 ||
    series.some(
      (name) =>
        name.length > 150 ||
        name.includes('://') ||
        Array.from(name).some((c) => c.charCodeAt(0) < 32)
    );
  const [interval, setInterval] = useState('1');
  const [issue, setIssue] = useState<Issue>();
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  const target = useRef<HTMLDivElement>(null);
  const ending = useRef(false);
  const url = '/api/v1/tracking/browser/' + provider;
  const headers = { 'X-Tracking-User-Id': String(userId) };

  useEffect(() => {
    if (window.location.protocol !== 'https:') return;
    const controller = new AbortController();
    void axios
      .get<Summary>(url, {
        headers: { 'X-Tracking-User-Id': String(userId) },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setInfo(data);
        setInterval(String(data.intervalHours ?? 1));
        setIssue(data.issue);
      })
      .catch(() => {
        if (!controller.signal.aborted) setIssue('unavailable');
      });
    return () => controller.abort();
  }, [url, userId, revision]);

  useEffect(() => {
    if (!setup || !target.current) return;
    const container = target.current;
    let live = true;
    let client: RFB | undefined;
    const lost = () => {
      if (!live || ending.current) return;
      setConnected(false);
      setSetup(undefined);
      setProfile('');
      setIssue('signin');
    };
    void import('@novnc/novnc')
      .then(({ default: Remote }) => {
        if (!live) return;
        // Only the standard display protocol travels over this connection.
        // No app login form, keyboard handlers or clipboard integration.
        client = new Remote(
          container,
          'wss://' + window.location.host + '/api/v1/tracking/browser/socket',
          {
            shared: false,
            wsProtocols: ['binary', setup.ticket],
          }
        );
        client.scaleViewport = true;
        client.addEventListener('connect', () => {
          if (live) setConnected(true);
        });
        client.addEventListener('disconnect', lost);
      })
      .catch(lost);
    return () => {
      live = false;
      client?.disconnect();
    };
  }, [setup]);

  if (!info?.enabled || (info.canAuthenticate === false && !info.linked))
    return issue ? (
      <PageErrorMessage
        title={t(messages.browserUnavailable)}
        retry={{
          onClick: () => setRevision((value) => value + 1),
          tooltip: t(messages.retry),
          busy,
        }}
      />
    ) : null;

  const run = (
    action:
      | 'start'
      | 'profile'
      | 'save'
      | 'cancel'
      | 'schedule'
      | 'sync'
      | 'disconnect'
  ) =>
    void onWrite(async () => {
      ending.current = action === 'save' || action === 'cancel';
      setIssue(undefined);
      try {
        const payload = {
          action,
          ...(setup && { id: setup.id }),
          ...(action === 'save' && { profile }),
          ...(action === 'save' && provider === 'hbo' && { series }),
          ...((action === 'save' || action === 'schedule') && {
            intervalHours: Number(interval),
          }),
        };
        const response = await axios.post(url, payload, {
          headers: { ...headers, 'X-CSRF-Token': info.csrf },
        });
        if (action === 'start') {
          setTitles('');
          setSetup(response.data);
          setConnected(false);
          setProfile('');
        } else if (action === 'profile') {
          setProfile(response.data.profile);
        } else if (action !== 'cancel') {
          const update: Summary = response.data;
          setInfo({
            ...update,
            enabled: true,
            canAuthenticate: info.canAuthenticate,
            csrf: info.csrf,
          });
          setInterval(String(update.intervalHours ?? 1));
          setIssue(update.issue);
          setConfirm(false);
        }
      } catch (error) {
        const reason = axios.isAxiosError(error)
          ? error.response?.data?.issue
          : undefined;
        setIssue(Object.hasOwn(issues, reason) ? reason : 'unavailable');
      } finally {
        if (ending.current) {
          setConnected(false);
          setSetup(undefined);
          setProfile('');
        }
      }
    });
  const date = (value: string) =>
    intl.formatDate(value, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    });
  const frequency = (
    <CompactSelect
      label={t(messages.browserSchedule)}
      value={interval}
      onChange={setInterval}
      options={[0, 1, 6, 12, 24].map((hours) => ({
        value: String(hours),
        label: hours ? t(messages.hours, { hours }) : t(messages.manual),
      }))}
    />
  );
  return (
    <>
      {issue && (
        <PageErrorMessage title={t(issues[issue])} severity="warning" />
      )}
      <p className="card-body-text">
        {t(provider === 'prime' ? messages.browserPrime : messages.browserHbo)}
      </p>
      {setup ? (
        <>
          <p className="card-subheading">{t(messages.browserInstructions)}</p>
          <div
            role="group"
            aria-label={t(messages.browserScreen)}
            ref={target}
            style={{ aspectRatio: '1024 / 768' }}
          />
          {profile && (
            <p className="card-body-text" role="status">
              {t(messages.browserProfile, { profile })}
            </p>
          )}
          {profile && provider === 'hbo' && (
            <div className="settings-form-row">
              <label htmlFor="hbo-series" className="card-body-text">
                {t(messages.browserSeries)}
              </label>
              <textarea
                id="hbo-series"
                rows={3}
                value={titles}
                disabled={busy}
                aria-invalid={invalid}
                onChange={(e) => setTitles(e.target.value)}
              />
              {invalid && (
                <p role="alert" className="settings-form-row-description">
                  {t(messages.browserSeriesError)}
                </p>
              )}
            </div>
          )}
          <div className="app-action-row" data-action-placement="leading">
            {profile && frequency}
            <Button
              type="button"
              disabled={!connected || busy || (!!profile && invalid)}
              buttonType="primary"
              onClick={() => run(profile ? 'save' : 'profile')}
            >
              {t(profile ? messages.browserSave : messages.browserCheck)}
            </Button>
            {profile && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => setProfile('')}
              >
                {t(messages.browserChange)}
              </Button>
            )}
            <Button type="button" disabled={busy} onClick={() => run('cancel')}>
              {t(globalMessages.cancel)}
            </Button>
          </div>
        </>
      ) : (
        <>
          {info.linked && !confirm && (
            <>
              {info.lastSync && (
                <p className="card-subheading" role="status">
                  {t(messages.browserLast, {
                    date: date(info.lastSync),
                    count: info.imported,
                    skipped: info.skipped,
                  })}
                </p>
              )}
              {info.nextSync && (
                <p className="card-subheading">
                  {t(messages.browserNext, { date: date(info.nextSync) })}
                </p>
              )}
              <div className="app-action-row" data-action-placement="leading">
                {frequency}
                {Number(interval) !== info.intervalHours && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => run('schedule')}
                  >
                    {t(messages.browserApply)}
                  </Button>
                )}
              </div>
            </>
          )}
          {confirm ? (
            <>
              <p className="card-body-text">{t(messages.browserForget)}</p>
              <div className="app-action-row" data-action-placement="leading">
                <Button
                  type="button"
                  disabled={busy}
                  buttonType="danger"
                  onClick={() => run('disconnect')}
                >
                  {t(messages.browserDisconnect)}
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  {t(globalMessages.cancel)}
                </Button>
              </div>
            </>
          ) : (
            <>
              {info.canAuthenticate !== false && (
                <p className="card-subheading">{t(messages.browserPrivacy)}</p>
              )}
              <div className="app-action-row" data-action-placement="leading">
                {info.linked && (
                  <Button
                    type="button"
                    disabled={busy}
                    buttonType="primary"
                    onClick={() => run('sync')}
                  >
                    {t(messages.browserSync)}
                  </Button>
                )}
                {info.canAuthenticate !== false && (
                  <Button
                    type="button"
                    disabled={busy}
                    buttonType={info.linked ? 'default' : 'primary'}
                    onClick={() => run('start')}
                  >
                    {t(
                      info.linked
                        ? messages.browserReconnect
                        : messages.browserLink
                    )}
                  </Button>
                )}
                {info.linked && (
                  <Button
                    type="button"
                    disabled={busy}
                    buttonType="danger"
                    onClick={() => setConfirm(true)}
                  >
                    {t(messages.browserDisconnect)}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
      <h3 className="card-title">{t(messages.browserFile)}</h3>
    </>
  );
}
