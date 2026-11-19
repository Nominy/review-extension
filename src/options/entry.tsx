import { mountKeyPanel } from '../ui/key-panel';
import { createReactComponents } from '@nominy/babel-extension-frontend';
import React, { useEffect, useState } from 'react';

const Ui = createReactComponents(React.createElement);
import { createRoot } from 'react-dom/client';
import { DEFAULT_SETTINGS, RUNTIME_POLICY } from '../core/runtime-config';
import { loadSettings, saveSettings } from '../core/storage';
import { ensureReviewUiStyles } from '../ui/styles';
import { errorMessage } from '../core/error-message';
import type { ExtensionSettings } from '../core/types';
import { D1_CAN_OPT_IN } from '../core/local-d1';
import { connectStudio, disconnectStudio, studioConnected } from '../core/lab-studio';

function OptionsApp() {
  const [status, setStatus] = useState('Loading…');
  const [error, setError] = useState(false);
  const [workflowMode, setWorkflowMode] = useState<ExtensionSettings['workflowMode']>(DEFAULT_SETTINGS.workflowMode);
  const [backendBaseUrl, setBackendBaseUrl] = useState(DEFAULT_SETTINGS.backendBaseUrl);
  const [backendFallbacks, setBackendFallbacks] = useState(DEFAULT_SETTINGS.backendBaseUrlFallbacks.join('\n'));
  const [refreshTimeoutMs, setRefreshTimeoutMs] = useState(String(DEFAULT_SETTINGS.refreshTimeoutMs));
  const [studio, setStudio] = useState(false);

  useEffect(() => {
    const host = document.getElementById('review-key-panel');
    if (host && !host.children.length) mountKeyPanel(host, async () => (await loadSettings()).backendBaseUrl);
  }, []);

  function applySettings(settings: ExtensionSettings): void {
    setWorkflowMode(settings.workflowMode);
    setBackendBaseUrl(settings.backendBaseUrl);
    setBackendFallbacks(settings.backendBaseUrlFallbacks.join('\n'));
    setRefreshTimeoutMs(String(settings.refreshTimeoutMs));
  }

  /** Runs a settings action and shows its success message, or its error. */
  async function run(action: () => Promise<string>): Promise<void> {
    try {
      const message = await action();
      setStatus(message);
      setError(false);
    } catch (nextError) {
      setStatus(errorMessage(nextError));
      setError(true);
    }
  }

  useEffect(() => {
    void run(async () => {
      applySettings(await loadSettings());
      setStudio(await studioConnected());
      return '';
    });
  }, []);

  const persist = () => run(async () => {
    // saveSettings sanitizes (blank or non-http(s) URLs and blank timeout fall back to defaults or are dropped), so show what was stored.
    applySettings(await saveSettings({
      workflowMode,
      backendBaseUrl,
      backendBaseUrlFallbacks: backendFallbacks.split(/\r?\n/),
      refreshTimeoutMs: Number(refreshTimeoutMs)
    }));
    return 'Saved.';
  });

  const reset = () => run(async () => {
    applySettings(await saveSettings(DEFAULT_SETTINGS));
    return 'Defaults restored.';
  });

  return (
    <Ui.Page as="div" accent="orange" className="br-page">
      <Ui.SettingsShell as="div" className="br-page-shell">
        <Ui.Surface as="div" className="br-shell-surface">
          <Ui.Header as="div" className="br-header">
            <div>
              <Ui.Title as="div" className="br-header-title">Babel Review Helper</Ui.Title>
              <Ui.Status as="div" className="br-header-status" data-error={error}>{status}</Ui.Status>
            </div>
          </Ui.Header>
          <Ui.Body as="div" className="br-main">
            <Ui.Stack as="div" className="br-stack">
              <div id="review-key-panel" hidden={workflowMode === 'local'} />
              <Ui.Card as="div" className="br-block">
                <Ui.Label as="label" className="br-label" htmlFor="workflowMode">Default workflow</Ui.Label>
                <select
                  className="br-select bui-select"
                  id="workflowMode"
                  onChange={(event) => setWorkflowMode(D1_CAN_OPT_IN && event.target.value === 'local' ? 'local' : event.target.value === 'fast' ? 'fast' : 'interactive')}
                  value={workflowMode}
                >
                  <option value="interactive">Interactive review</option>
                  <option value="fast">Fast</option>
                  {D1_CAN_OPT_IN && <option value="local">Local D1 preview (experimental)</option>}
                </select>
                {workflowMode === 'local' && <Ui.Hint as="div" className="br-helper">
                  Saving opens the workspace and downloads the 1.59 GB WebGPU model once. Pause or resume there; later reviews use the saved model offline.
                  <a href="dist/d1/index.html" onClick={e=>{e.preventDefault();void chrome.runtime.sendMessage('babel:d1:open').then(r=>{if(!r?.ok)alert(r?.error||'Save Local D1 first.');});}}> Open the local D1 workspace.</a>
                  No model key, cloud fallback or automatic feedback application. Finish any open hosted review before switching.
                </Ui.Hint>}
              </Ui.Card>

              <Ui.Card as="div" className="br-block">
                <Ui.Label as="label" className="br-label" htmlFor="backendBaseUrl">Server URL</Ui.Label>
                {RUNTIME_POLICY.allowBackendOverrides ? (
                  <input
                    className="br-input bui-input"
                    id="backendBaseUrl"
                    onChange={(event) => setBackendBaseUrl(event.target.value)}
                    type="url"
                    value={backendBaseUrl}
                  />
                ) : (
                  <Ui.Card as="div" className="br-readonly-value">{backendBaseUrl}</Ui.Card>
                )}
              </Ui.Card>

              {RUNTIME_POLICY.allowBackendOverrides ? (
                <Ui.Card as="div" className="br-block">
                  <Ui.Label as="label" className="br-label" htmlFor="backendFallbacks">Backup server URLs</Ui.Label>
                  <textarea
                    className="br-textarea bui-textarea"
                    id="backendFallbacks"
                    onChange={(event) => setBackendFallbacks(event.target.value)}
                    value={backendFallbacks}
                  />
                </Ui.Card>
              ) : (
                <Ui.Card as="div" className="br-block">
                  <Ui.Label as="div" className="br-label">Server</Ui.Label>
                  <Ui.Hint as="div" className="br-helper">
                    Uses the official server.
                  </Ui.Hint>
                </Ui.Card>
              )}

              <Ui.Card as="div" className="br-block">
                <Ui.Label as="label" className="br-label" htmlFor="refreshTimeoutMs">Refresh timeout (ms)</Ui.Label>
                <input
                  className="br-input bui-input"
                  id="refreshTimeoutMs"
                  min="1000"
                  onChange={(event) => setRefreshTimeoutMs(event.target.value)}
                  step="500"
                  type="number"
                  value={refreshTimeoutMs}
                />
              </Ui.Card>

              <Ui.Row as="div" className="br-inline-actions">
                <button className="br-button bui-button" data-variant="primary" onClick={() => void persist()} type="button">
                  Save
                </button>
                <button className="br-button bui-button" data-variant="ghost" onClick={() => void reset()} type="button">
                  Reset defaults
                </button>
              </Ui.Row>
              {workflowMode !== 'local' && (
                <Ui.Card as="div" className="br-block">
                  <Ui.Label as="div" className="br-label">Template Lab</Ui.Label>
                  <Ui.Hint as="div" className="br-helper">
                    For template editors. Template Lab at studio.reviewgen.ovh runs replays with your saved key once you connect it. Chrome asks for access to that one site.
                  </Ui.Hint>
                  <Ui.Row as="div" className="br-inline-actions">
                    {studio ? (
                      <button className="br-button bui-button" data-variant="ghost" type="button" onClick={() => void run(async () => {
                        await disconnectStudio();
                        setStudio(false);
                        return 'Template Lab disconnected.';
                      })}>
                        Disconnect Template Lab
                      </button>
                    ) : (
                      // Chrome only shows the permission prompt from a click, so nothing is awaited before the request.
                      <button className="br-button bui-button" type="button" onClick={() => void run(async () => {
                        const connected = await connectStudio();
                        setStudio(connected);
                        return connected ? 'Template Lab connected. Reload its page.' : 'Chrome did not grant access to studio.reviewgen.ovh.';
                      })}>
                        Connect Template Lab
                      </button>
                    )}
                  </Ui.Row>
                </Ui.Card>
              )}
              <Ui.Card as="div" className="br-block">
                <Ui.Hint as="div" className="br-helper">
                  Made by Naftsan.{' '}
                  <Ui.Button as="a"
                    className="br-button"
                    data-size="sm"
                    data-variant="ghost"
                    href="https://ko-fi.com/naftsan"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Support on Ko-fi
                  </Ui.Button>
                </Ui.Hint>
              </Ui.Card>
            </Ui.Stack>
          </Ui.Body>
        </Ui.Surface>
      </Ui.SettingsShell>
    </Ui.Page>
  );
}

ensureReviewUiStyles();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Options root element is missing.');
}

createRoot(rootElement).render(<OptionsApp />);
