import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import { Composition, installCompositionProject } from './ProjectComposition';
import { ErrorBoundary } from './ErrorBoundary';
import { useModal } from '../useModal';
import { browserCache } from '../../../projects/src/storage/browser-cache.mjs';
import {
  emptyEpisodeWorkflow,
  newEpisodeRow,
  splitEpisodeScript,
  episodeSceneId,
  episodeReadiness,
  validateEpisodeWorkflow,
} from '../../../projects/src/production/episode-workflow.mjs';
import './styles/episode-builder.css';

async function request(path: string, body?: any, method = body ? 'POST' : 'GET') {
  const r = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(Error(data.error || 'Chưa kết nối được Studio.'), { status: r.status });
  return data;
}
const steps = ['Kịch bản', 'Chia cảnh', 'Nhân vật & bối cảnh', 'Dựng cảnh', 'Xem toàn tập'];
const uniqueImages = (asset: any): any[] => [
  ...new Map((Object.values(asset.groups).flat() as any[]).map((i) => [i.id, i])).values(),
];
const noop = () => {};
function EpisodeScenePreview({ scene }: any) {
  const inputProps = useMemo(
    () => ({ scene: scene.id, document: scene.document, register: noop, unregister: noop }),
    [scene],
  );
  installCompositionProject({ scenes: [scene] });
  return (
    <div className="episode-preview" role="region" aria-label={'Xem trước cảnh ' + scene.title}>
      <ErrorBoundary label="xem trước cảnh" resetKey={scene.id + ':' + scene.document.revision}>
        <Player
          numberOfSharedAudioTags={16}
          key={scene.id + ':' + scene.document.revision}
          component={Composition}
          inputProps={inputProps}
          durationInFrames={scene.duration}
          compositionWidth={1920}
          compositionHeight={1080}
          fps={30}
          controls
          style={{ width: '100%' }}
        />
      </ErrorBoundary>
    </div>
  );
}

export function EpisodeBuilder({ open, projectId, onClose, onEdit, onFilm, onChanged }: any) {
  const modal = useModal(open),
    [draft, setDraft] = useState<any>(emptyEpisodeWorkflow),
    [project, setProject] = useState<any>(null),
    [catalog, setCatalog] = useState<any[]>([]),
    [assemblies, setAssemblies] = useState<any[]>([]),
    [voices, setVoices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [resourceError, setResourceError] = useState(''),
    [saved, setSaved] = useState(''),
    [selected, setSelected] = useState(''),
    [query, setQuery] = useState(''),
    [actorId, setActorId] = useState(''),
    [job, setJob] = useState<any>(null),
    [reviews, setReviews] = useState<any>({}),
    [checks, setChecks] = useState([false, false, false]),
    [reload, setReload] = useState(0),
    [conflict, setConflict] = useState(false),
    [resetTarget, setResetTarget] = useState<any>(null);
  const ref = useRef(draft),
    mounted = useRef(true),
    requesting = useRef(false),
    generation = useRef(0);
  ref.current = draft;
  const cacheKey = 'episode-builder:' + projectId,
    url = '/api/episode-workflows/' + projectId;
  const row = draft.rows.find((r: any) => r.id === selected) ?? draft.rows[0],
    built = (r: any) => project?.scenes.find((s: any) => s.id === episodeSceneId(r)),
    step = draft.step;
  const dirty = JSON.stringify(draft) !== saved;
  const audioMatches =
    !!row &&
    job?.projectId === projectId &&
    job?.voiceId === draft.voiceId &&
    JSON.stringify(job?.lines) ===
      JSON.stringify(
        row.text
          .split(/\r?\n/)
          .map((s: string) => s.trim())
          .filter(Boolean),
      );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    let live = true;
    generation.current++;
    setLoading(true);
    setProject(null);
    setError('');
    setConflict(false);
    request(url)
      .then((data) => {
        if (!live) return;
        const server = data.workflow;
        let next = server;
        const cached = browserCache.getItem(cacheKey);
        if (cached)
          try {
            const local = validateEpisodeWorkflow(JSON.parse(cached));
            if (local.revision === server.revision) next = local;
            else if (JSON.stringify(local) !== JSON.stringify(server)) {
              browserCache.setItem(cacheKey + ':archived:' + Date.now(), cached);
              setResourceError(
                'Có nháp cũ trên trình duyệt; đang dùng bản máy chủ mới hơn. Đã giữ riêng bản nháp cũ trên trình duyệt.',
              );
            }
          } catch {}
        ref.current = next;
        setDraft(next);
        setSaved(JSON.stringify(server));
        setProject(data.project);
        setReviews(data.reviews ?? {});
        setSelected((current: string) =>
          next.rows.some((r: any) => r.id === current) ? current : (next.rows[0]?.id ?? ''),
        );
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    const resources = [
      request('/api/library/catalog'),
      request('/api/assemblies'),
      request('/api/created-scenes/voices'),
    ];
    Promise.allSettled(resources).then((results) => {
      if (!live) return;
      if (results[0].status === 'fulfilled') setCatalog(results[0].value);
      if (results[1].status === 'fulfilled') setAssemblies(results[1].value);
      if (results[2].status === 'fulfilled') setVoices(results[2].value.voices);
      const failures = results.filter((r) => r.status === 'rejected');
      if (failures.length)
        setResourceError(
          'Chưa tải được một phần kho hoặc giọng đọc. Bạn vẫn có thể soạn kịch bản; hãy thử tải lại.',
        );
    });
    return () => {
      live = false;
      generation.current++;
    };
  }, [open, projectId, reload]);
  useEffect(() => {
    if (!loading && dirty) browserCache.setItem(cacheKey, JSON.stringify(draft));
  }, [draft, loading, dirty, cacheKey]);
  useEffect(() => {
    setChecks([false, false, false]);
    setJob(null);
  }, [selected]);
  useEffect(() => {
    if (!open || !row || draft.audioMode !== 'voice' || step !== 3) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await request('/api/created-scenes/audio?id=' + row.id);
        if (live) {
          setJob(data);
          if (['queued', 'running', 'cancelling'].includes(data.status)) timer = setTimeout(poll, 1200);
        }
      } catch (e: any) {
        if (live && e.status !== 404) setError(e.message);
      }
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, row?.id, step, draft.audioMode, job?.status === 'queued', job?.status === 'running']);
  const patch = (change: any) => setDraft((d: any) => ({ ...d, ...change }));
  const patchRow = (id: string, change: any) =>
    setDraft((d: any) => ({ ...d, rows: d.rows.map((r: any) => (r.id === id ? { ...r, ...change } : r)) }));
  const operate = async (task: () => Promise<void>) => {
    if (requesting.current) return;
    requesting.current = true;
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      await task();
    } catch (e: any) {
      if (mounted.current && current === generation.current) {
        setError(e.message);
        if (e.status === 409) setConflict(true);
      }
    } finally {
      requesting.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const save = async () => {
    const snapshot = ref.current;
    if (JSON.stringify(snapshot) === saved) return snapshot;
    const data = await request(url, snapshot, 'PUT');
    if (!mounted.current) return data.workflow;
    ref.current = data.workflow;
    setDraft(data.workflow);
    setSaved(JSON.stringify(data.workflow));
    setProject(data.project);
    browserCache.removeItem(cacheKey);
    return data.workflow;
  };
  const close = () => {
    if (!project || conflict) {
      onClose();
      return;
    }
    operate(async () => {
      await save();
      onChanged();
      onClose();
    });
  };
  const go = (index: number) =>
    operate(async () => {
      ref.current = { ...ref.current, step: index };
      setDraft(ref.current);
      await save();
    });
  const changeOrder = (id: string, delta: number) => {
    const rows = [...draft.rows],
      index = rows.findIndex((r: any) => r.id === id),
      dest = index + delta;
    if (dest < 0 || dest >= rows.length) return;
    [rows[index], rows[dest]] = [rows[dest], rows[index]];
    patch({ rows });
  };
  const split = (mode: string) => {
    try {
      const rows = splitEpisodeScript(draft.script, () => crypto.randomUUID(), mode);
      patch({ rows, step: 1 });
      setSelected(rows[0]?.id ?? '');
    } catch (e: any) {
      setError(e.message);
    }
  };
  const startAudio = () =>
    operate(async () => {
      const latest = await save(),
        current = latest.rows.find((r: any) => r.id === row.id);
      if (!current) return;
      const data = await request('/api/created-scenes/audio', {
        id: current.id,
        projectId,
        text: current.text,
        voiceId: latest.voiceId,
      });
      setJob(data);
    });
  const build = () =>
    operate(async () => {
      const latest = await save(),
        fresh = await request(url),
        data = await request(url + '/rows/' + row.id + '/build', {
          revision: latest.revision,
          projectRevision: fresh.project.revision,
        });
      setProject(data.project);
      onChanged();
    });
  const resetScene = () =>
    operate(async () => {
      await save();
      const fresh = await request(url),
        scene = fresh.project.scenes.find((s: any) => s.id === episodeSceneId(resetTarget)),
        data = await request(url + '/rows/' + resetTarget.id + '/reset', {
          revision: ref.current.revision,
          projectRevision: fresh.project.revision,
          documentRevision: scene.document.revision,
        });
      ref.current = data.workflow;
      setDraft(data.workflow);
      setSaved(JSON.stringify(data.workflow));
      setProject(data.project);
      setSelected(data.rowId);
      setResetTarget(null);
      browserCache.removeItem(cacheKey);
    });
  const edit = (scene: any) =>
    operate(async () => {
      await save();
      await onEdit(scene.id);
    });
  const review = () =>
    operate(async () => {
      const scene = built(row),
        data = await request(url + '/rows/' + row.id + '/review', {
          documentRevision: scene.document.revision,
          projectRevision: project.revision,
          checks,
        });
      setReviews((r: any) => ({ ...r, [row.id]: data.review }));
    });
  useEffect(() => {
    if (!open) return;
    const focus = () => {
      if (modal.current && !modal.current.contains(document.activeElement))
        modal.current.querySelector<HTMLElement>('[aria-current="step"]')?.focus();
    };
    focus();
    const outsideKey = (e: KeyboardEvent) => {
      if (modal.current?.contains(e.target as Node)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!busy && !loading && !conflict)
          operate(async () => {
            await save();
          });
      }
      if (e.key === 'Escape' && !busy && !loading) close();
    };
    document.addEventListener('keydown', outsideKey);
    return () => document.removeEventListener('keydown', outsideKey);
  }, [open, step, loading, busy, conflict, draft]);
  if (!open) return null;
  const backgrounds = catalog.filter(
    (a) => a.type === 'backgrounds' && a.name.toLowerCase().includes(query.toLowerCase()),
  );
  const characters = catalog.filter((a) => a.type === 'characters'),
    actor = characters.find((a) => a.id === actorId),
    rowBuilt = row && built(row),
    hasBuilt = draft.rows.some(built);
  const reviewed = (r: any) => {
    const scene = built(r),
      review = reviews[r.id];
    return !!scene && review?.documentRevision === scene.document.revision;
  };
  return (
    <div
      className="episode-overlay"
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (!busy && !loading && !conflict)
            operate(async () => {
              await save();
            });
        }
        if (e.key === 'Escape' && !busy && !loading) close();
      }}
    >
      <div
        className="episode-builder"
        ref={modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="episode-title"
      >
        <header className="episode-heading">
          <div>
            <small>{project?.title ?? 'STUDIO'}</small>
            <h2 id="episode-title">Xây dựng tập phim</h2>
          </div>
          <div>
            <span role="status">
              {busy ? 'Đang xử lý…' : loading ? 'Đang mở…' : dirty ? 'Nháp chưa lưu' : 'Đã lưu nháp'}
            </span>
            <button
              disabled={busy || loading || conflict}
              onClick={() =>
                operate(async () => {
                  await save();
                })
              }
            >
              Lưu nháp tập
            </button>
            <button aria-label="Đóng xây dựng tập" disabled={busy} onClick={loading ? onClose : close}>
              ✕
            </button>
          </div>
        </header>
        <nav className="episode-steps" aria-label="Các bước xây dựng tập">
          {steps.map((title, i) => (
            <button
              key={title}
              disabled={busy || loading || conflict}
              aria-current={step === i ? 'step' : undefined}
              className={step === i ? 'active' : ''}
              onClick={() => go(i)}
            >
              <b>{i + 1}</b>
              <span>{title}</span>
            </button>
          ))}
        </nav>
        {error && (
          <div className="episode-error" role="alert">
            {error}{' '}
            <button
              disabled={busy}
              onClick={() => {
                setResourceError('');
                setReload((n) => n + 1);
              }}
            >
              Tải lại bản đã lưu
            </button>
            {conflict && (
              <p>Nội dung chưa lưu được giữ trên trình duyệt. Sao chép phần cần giữ trước khi tải lại.</p>
            )}
          </div>
        )}
        {resourceError && (
          <div className="episode-notice">
            {resourceError}
            <button
              disabled={busy}
              onClick={() => {
                setResourceError('');
                setReload((n) => n + 1);
              }}
            >
              Tải lại dữ liệu
            </button>
          </div>
        )}
        {resetTarget && (
          <div className="episode-error" role="alert">
            <strong>Làm lại “{resetTarget.title}”?</strong>
            <p>
              Bản dựng hiện tại sẽ rời timeline và được giữ trong lịch sử dữ liệu. Nội dung và lựa chọn tài
              nguyên trở lại nháp để sửa; giọng đọc sẽ dùng công việc mới.
            </p>
            <button disabled={busy} onClick={resetScene}>
              Xác nhận làm lại cảnh
            </button>
            <button disabled={busy} onClick={() => setResetTarget(null)}>
              Giữ cảnh hiện tại
            </button>
          </div>
        )}
        {loading ? (
          <div className="episode-content" role="status">
            Đang đọc kịch bản và cảnh đã lưu…
          </div>
        ) : !project ? (
          <div className="episode-content">Chưa mở được dự án. Hãy thử kết nối lại.</div>
        ) : (
          <div className="episode-content" inert={busy || conflict}>
            {step === 0 && (
              <section className="episode-script">
                <h3>Bắt đầu bằng câu chuyện của bạn</h3>
                <p>
                  Dán kịch bản, lời kể hoặc thoại. Bạn quyết định cách chia cảnh và diễn xuất ở các bước sau.
                </p>
                <label>
                  Kịch bản toàn tập
                  <textarea
                    aria-label="Kịch bản toàn tập"
                    rows={11}
                    maxLength={150000}
                    value={draft.script}
                    onChange={(e) => patch({ script: e.target.value })}
                    placeholder={'Đoạn mở đầu…\n\nTình tiết tiếp theo…'}
                  />
                </label>
                <label>
                  Mở tệp kịch bản (.txt)
                  <input
                    aria-label="Mở tệp kịch bản"
                    type="file"
                    accept=".txt,text/plain"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file)
                        operate(async () => {
                          if (file.size > 600000) throw Error('Tệp kịch bản quá lớn. Tối đa 150.000 ký tự.');
                          const text = await file.text();
                          if (text.length > 150000) throw Error('Kịch bản tối đa 150.000 ký tự.');
                          patch({ script: text.replace(/^\uFEFF/, '') });
                        });
                    }}
                  />
                </label>
                <div className="episode-options">
                  <label>
                    Cách dựng
                    <select
                      aria-label="Cách dựng tập"
                      value={draft.audioMode}
                      onChange={(e) => patch({ audioMode: e.target.value })}
                    >
                      <option value="silent">Dựng trước, chưa có giọng đọc</option>
                      <option value="voice">Dựng với giọng đọc</option>
                    </select>
                  </label>
                  {draft.audioMode === 'voice' && (
                    <label>
                      Giọng đọc
                      <select
                        aria-label="Giọng đọc tập"
                        value={draft.voiceId}
                        onChange={(e) => patch({ voiceId: e.target.value })}
                      >
                        <option value="">Chọn giọng đọc</option>
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label || v.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <p className="episode-hint">
                  Chia theo đoạn trống giữ các câu trong cùng tình tiết. Chia theo dòng phù hợp khi bạn đã
                  viết mỗi cảnh một dòng. Bạn có thể sửa cách chia ở bước tiếp theo.
                </p>
                {!draft.rows.length ? (
                  <div className="episode-actions">
                    <button
                      className="primary"
                      disabled={!draft.script.trim()}
                      onClick={() => split('paragraph')}
                    >
                      Chia theo đoạn trống
                    </button>
                    <button disabled={!draft.script.trim()} onClick={() => split('line')}>
                      Mỗi dòng một cảnh
                    </button>
                    <button
                      onClick={() => {
                        const item = newEpisodeRow(crypto.randomUUID());
                        patch({ rows: [item], step: 1 });
                        setSelected(item.id);
                      }}
                    >
                      Tự thêm từng cảnh
                    </button>
                  </div>
                ) : (
                  <div className="episode-notice">
                    Đã có {draft.rows.length} cảnh. Kịch bản gốc được giữ để đối chiếu; sửa từng cảnh ở bước
                    Chia cảnh.<button onClick={() => go(1)}>Sửa danh sách cảnh</button>
                  </div>
                )}
              </section>
            )}
            {step === 1 && (
              <section>
                <div className="episode-section-heading">
                  <div>
                    <h3>Quyết định nội dung và thứ tự cảnh</h3>
                    <p>Mỗi cảnh là một tình tiết liên tục. Có thể gộp nhiều câu vào cùng cảnh.</p>
                  </div>
                  <button
                    onClick={() => {
                      const item = newEpisodeRow(crypto.randomUUID());
                      patch({ rows: [...draft.rows, item] });
                      setSelected(item.id);
                    }}
                  >
                    ＋ Thêm cảnh vào tập
                  </button>
                </div>
                {!draft.rows.length && <p>Chưa có cảnh. Quay lại nhập kịch bản hoặc thêm cảnh trống.</p>}
                <div className="episode-scene-cards">
                  {draft.rows.map((r: any, i: number) => (
                    <article key={r.id} className="episode-scene-card">
                      <div className="episode-card-heading">
                        <b>Cảnh {i + 1}</b>
                        <span>{built(r) ? 'Đã có trong editor' : 'Chưa dựng'}</span>
                        <div>
                          <button
                            aria-label={'Đưa cảnh ' + (i + 1) + ' lên'}
                            disabled={!i}
                            onClick={() => changeOrder(r.id, -1)}
                          >
                            ↑
                          </button>
                          <button
                            aria-label={'Đưa cảnh ' + (i + 1) + ' xuống'}
                            disabled={i === draft.rows.length - 1}
                            onClick={() => changeOrder(r.id, 1)}
                          >
                            ↓
                          </button>
                          {!built(r) && (
                            <button
                              aria-label={'Xóa cảnh nháp ' + (i + 1)}
                              onClick={() => patch({ rows: draft.rows.filter((v: any) => v.id !== r.id) })}
                            >
                              Xóa
                            </button>
                          )}
                        </div>
                      </div>
                      <label>
                        Tên cảnh
                        <input
                          aria-label={'Tên cảnh ' + (i + 1)}
                          maxLength={100}
                          disabled={!!built(r)}
                          value={r.title}
                          onChange={(e) => patchRow(r.id, { title: e.target.value })}
                        />
                      </label>
                      <label>
                        Lời kể / nội dung
                        <textarea
                          aria-label={'Nội dung cảnh ' + (i + 1)}
                          rows={3}
                          disabled={!!built(r)}
                          value={r.text}
                          onChange={(e) => patchRow(r.id, { text: e.target.value })}
                        />
                      </label>
                      {!built(r) && (
                        <div className="episode-actions">
                          <button
                            disabled={!r.text.includes('\n')}
                            onClick={() => {
                              const parts = r.text.split(/\r?\n/).filter((s: string) => s.trim()),
                                mid = Math.ceil(parts.length / 2),
                                item = {
                                  ...newEpisodeRow(crypto.randomUUID(), parts.slice(mid).join('\n')),
                                  title: r.title + ' · tiếp',
                                };
                              patch({
                                rows: draft.rows.flatMap((v: any) =>
                                  v.id === r.id
                                    ? [{ ...r, text: parts.slice(0, mid).join('\n') }, item]
                                    : [v],
                                ),
                              });
                            }}
                          >
                            Tách thành hai cảnh
                          </button>
                          <button
                            disabled={i === draft.rows.length - 1 || !!built(draft.rows[i + 1])}
                            onClick={() => {
                              const next = draft.rows[i + 1];
                              patch({
                                rows: draft.rows.flatMap((v: any) =>
                                  v.id === r.id
                                    ? [{ ...r, text: r.text + '\n' + next.text }]
                                    : v.id === next.id
                                      ? []
                                      : [v],
                                ),
                              });
                            }}
                          >
                            Gộp với cảnh sau
                          </button>
                        </div>
                      )}
                      <details>
                        <summary>Ý đồ diễn xuất và ghi chú</summary>
                        <div className="episode-intent">
                          {[
                            ['before', 'Trạng thái trước'],
                            ['action', 'Hành động / tác động'],
                            ['after', 'Kết quả cần nhìn thấy'],
                            ['notes', 'Ghi chú dựng'],
                          ].map(([field, label]) => (
                            <label key={field}>
                              {label}
                              <textarea
                                rows={2}
                                maxLength={3000}
                                disabled={!!built(r)}
                                value={r[field]}
                                onChange={(e) => patchRow(r.id, { [field]: e.target.value })}
                              />
                            </label>
                          ))}
                        </div>
                      </details>
                      {built(r) && (
                        <div className="episode-actions">
                          <button onClick={() => edit(built(r))}>Mở cảnh để chỉnh hình</button>
                          <button
                            disabled={project.lockedPrefix.includes(built(r).id)}
                            onClick={() => setResetTarget(r)}
                          >
                            Làm lại cảnh để sửa nội dung
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}
            {(step === 2 || step === 3) && (
              <div className="episode-columns">
                <aside className="episode-scenes-nav" aria-label="Cảnh trong nháp">
                  {draft.rows.map((r: any, i: number) => (
                    <button
                      key={r.id}
                      className={row?.id === r.id ? 'active' : ''}
                      onClick={() => {
                        setSelected(r.id);
                        setQuery('');
                      }}
                    >
                      <b>{i + 1}</b>
                      <span>
                        {r.title}
                        <small>
                          {built(r)
                            ? 'Đã dựng'
                            : episodeReadiness(r, draft).length
                              ? 'Cần bổ sung'
                              : 'Sẵn sàng dựng'}
                        </small>
                      </span>
                    </button>
                  ))}
                  {!draft.rows.length && <p>Chưa có cảnh. Thêm cảnh ở bước 2.</p>}
                </aside>
                {row && (
                  <section className="episode-scene-detail">
                    <h3>{row.title}</h3>
                    <p className="episode-excerpt">{row.text || 'Chưa có nội dung'}</p>
                    {step === 2 && (
                      <>
                        <p>
                          Chọn nền, pose và các bộ đã thiết kế. Bố cục ban đầu có thể sửa hoàn toàn trong
                          editor.
                        </p>
                        {rowBuilt && (
                          <div className="episode-notice">
                            Cảnh đã dựng; mở editor để chỉnh tài nguyên và chuyển động.
                            <button onClick={() => edit(rowBuilt)}>Mở cảnh trong editor</button>
                          </div>
                        )}
                        <fieldset disabled={!!rowBuilt}>
                          <legend>Bối cảnh</legend>
                          <input
                            aria-label="Tìm bối cảnh cho tập"
                            placeholder="Tìm tên bối cảnh…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                          />
                          {row.backgroundId && (
                            <button
                              className="episode-text-button"
                              onClick={() => patchRow(row.id, { backgroundId: '' })}
                            >
                              Bỏ nền đã chọn
                            </button>
                          )}
                          <div className="episode-backgrounds">
                            {backgrounds.slice(0, 18).map((a) => {
                              const items = uniqueImages(a),
                                image = items.find((i) => i.id === row.backgroundId) || items[0];
                              return (
                                image && (
                                  <div
                                    className={
                                      'episode-bg ' +
                                      (items.some((i) => i.id === row.backgroundId) ? 'selected' : '')
                                    }
                                    key={a.id}
                                  >
                                    <button
                                      aria-label={'Dùng bối cảnh ' + a.name}
                                      onClick={() => patchRow(row.id, { backgroundId: image.id })}
                                    >
                                      <img src={image.url} alt="" loading="lazy" />
                                      <strong>{a.name}</strong>
                                    </button>
                                    {items.length > 1 && (
                                      <select
                                        aria-label={'Lớp nền ' + a.name}
                                        value={image.id}
                                        onChange={(e) => patchRow(row.id, { backgroundId: e.target.value })}
                                      >
                                        {items.map((item) => (
                                          <option key={item.id} value={item.id}>
                                            {item.name}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                )
                              );
                            })}
                          </div>
                          {backgrounds.length > 18 && (
                            <p>Nhập tên để lọc thêm {backgrounds.length - 18} bối cảnh.</p>
                          )}
                          {!backgrounds.length && (
                            <p>Không tìm thấy nền. Hãy đổi từ khóa hoặc dùng bộ bối cảnh đã lưu bên dưới.</p>
                          )}
                        </fieldset>
                        <fieldset disabled={!!rowBuilt}>
                          <legend>Nhân vật và pose ban đầu</legend>
                          <div className="episode-actor-list">
                            {row.characters.map((c: any, i: number) => {
                              const owner = characters.find((a) => a.id === c.catalogId),
                                pose = owner?.groups.poses?.find((p: any) => p.id === c.itemIds[0]);
                              return (
                                <div className="episode-actor" key={i}>
                                  {pose && <img src={pose.url} alt="" />}
                                  <div>
                                    <strong>{owner?.name ?? 'Tài nguyên không còn trong kho'}</strong>
                                    <label>
                                      Pose
                                      <select
                                        aria-label={'Pose nhân vật ' + (i + 1)}
                                        value={c.itemIds[0]}
                                        onChange={(e) =>
                                          patchRow(row.id, {
                                            characters: row.characters.map((v: any, n: number) =>
                                              n === i
                                                ? { ...v, itemIds: [e.target.value, ...v.itemIds.slice(1)] }
                                                : v,
                                            ),
                                          })
                                        }
                                      >
                                        {owner?.groups.poses?.map((p: any) => (
                                          <option key={p.id} value={p.id}>
                                            {p.name}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                    <label>
                                      Khuôn mặt
                                      <select
                                        aria-label={'Mặt nhân vật ' + (i + 1)}
                                        value={c.itemIds[1] ?? ''}
                                        onChange={(e) =>
                                          patchRow(row.id, {
                                            characters: row.characters.map((v: any, n: number) =>
                                              n === i
                                                ? {
                                                    ...v,
                                                    itemIds: [
                                                      v.itemIds[0],
                                                      ...(e.target.value ? [e.target.value] : []),
                                                    ],
                                                  }
                                                : v,
                                            ),
                                          })
                                        }
                                      >
                                        <option value="">Giữ mặt trên pose</option>
                                        {owner?.groups.faces?.map((p: any) => (
                                          <option key={p.id} value={p.id}>
                                            {p.name}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>
                                  <button
                                    aria-label={'Bỏ nhân vật ' + (i + 1)}
                                    onClick={() =>
                                      patchRow(row.id, {
                                        characters: row.characters.filter((_: any, n: number) => n !== i),
                                      })
                                    }
                                  >
                                    Bỏ
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                          <div className="episode-actions">
                            <select
                              aria-label="Chọn nhân vật thêm vào cảnh"
                              value={actorId}
                              onChange={(e) => setActorId(e.target.value)}
                            >
                              <option value="">Chọn từ kho nhân vật</option>
                              {characters.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                            <button
                              disabled={!actor?.groups.poses?.length || row.characters.length >= 8}
                              onClick={() =>
                                patchRow(row.id, {
                                  characters: [
                                    ...row.characters,
                                    {
                                      catalogId: actor.id,
                                      itemIds: [
                                        actor.groups.poses[0].id,
                                        ...(actor.groups.faces?.[0] ? [actor.groups.faces[0].id] : []),
                                      ],
                                    },
                                  ],
                                })
                              }
                            >
                              ＋ Thêm nhân vật
                            </button>
                          </div>
                        </fieldset>
                        <fieldset disabled={!!rowBuilt}>
                          <legend>Bộ nhân vật / bối cảnh đã thiết kế</legend>
                          <p>Bộ giữ liên kết cha–con, điểm cầm theo pose, thứ tự lớp và độ sâu đã lưu.</p>
                          {assemblies.map((a) => (
                            <label className="episode-checkbox" key={a.id}>
                              <input
                                type="checkbox"
                                checked={row.assemblyIds.includes(a.id)}
                                onChange={(e) =>
                                  patchRow(row.id, {
                                    assemblyIds: e.target.checked
                                      ? [...row.assemblyIds, a.id]
                                      : row.assemblyIds.filter((id: string) => id !== a.id),
                                  })
                                }
                              />
                              {a.name}
                              <small>{a.count} đối tượng</small>
                            </label>
                          ))}
                          {!assemblies.length && (
                            <p>
                              Chưa có bộ lưu sẵn. Bạn vẫn có thể dựng từ kho; sau đó lưu mẫu trong bảng đối
                              tượng để dùng cho những cảnh sau.
                            </p>
                          )}
                        </fieldset>
                        <fieldset disabled={!!rowBuilt}>
                          <legend>Thiết lập ban đầu</legend>
                          <label>
                            Camera
                            <select
                              aria-label="Camera cảnh"
                              value={row.camera}
                              onChange={(e) => patchRow(row.id, { camera: e.target.value })}
                            >
                              <option value="off">Giữ camera của bộ / đứng yên</option>
                              <option value="pan-right">Lia sang phải</option>
                              <option value="pan-left">Lia sang trái</option>
                              <option value="push-in">Tiến gần</option>
                            </select>
                          </label>
                          {draft.audioMode === 'silent' && (
                            <label>
                              Thời lượng dự kiến (giây)
                              <input
                                aria-label="Thời lượng cảnh"
                                type="number"
                                min={1}
                                max={600}
                                step={0.1}
                                value={row.seconds}
                                onChange={(e) => patchRow(row.id, { seconds: Number(e.target.value) })}
                              />
                            </label>
                          )}
                        </fieldset>
                        {!rowBuilt && draft.rows.length > 1 && (
                          <button
                            onClick={() =>
                              patch({
                                rows: draft.rows.map((r: any) =>
                                  r.id === row.id || built(r)
                                    ? r
                                    : {
                                        ...r,
                                        backgroundId: row.backgroundId,
                                        characters: structuredClone(row.characters),
                                        assemblyIds: [...row.assemblyIds],
                                        camera: row.camera,
                                      },
                                ),
                              })
                            }
                          >
                            Dùng lựa chọn này cho các cảnh chưa dựng
                          </button>
                        )}
                      </>
                    )}
                    {step === 3 && (
                      <>
                        <div className="episode-intent-summary">
                          {row.before && (
                            <p>
                              <b>Trước:</b> {row.before}
                            </p>
                          )}
                          {row.action && (
                            <p>
                              <b>Hành động:</b> {row.action}
                            </p>
                          )}
                          {row.after && (
                            <p>
                              <b>Kết quả:</b> {row.after}
                            </p>
                          )}
                        </div>
                        {rowBuilt ? (
                          <>
                            <EpisodeScenePreview scene={rowBuilt} />
                            <div className="episode-notice">
                              Đã tạo cảnh trong timeline · {(rowBuilt.duration / 30).toFixed(1)} giây. Tiếp
                              tục diễn xuất, thay pose, kéo chuyển động và chỉnh các lớp trong editor.
                            </div>
                            <button className="primary" onClick={() => edit(rowBuilt)}>
                              Mở cảnh để dựng tiếp
                            </button>
                          </>
                        ) : (
                          <>
                            <h4>Kiểm tra trước khi tạo cảnh</h4>
                            {episodeReadiness(row, draft).length ? (
                              <ul>
                                {episodeReadiness(row, draft).map((message: string) => (
                                  <li key={message}>{message}</li>
                                ))}
                              </ul>
                            ) : (
                              <p>
                                Đã có nội dung và bối cảnh. Cảnh tạo ra là bố cục ban đầu, cần xem và dựng
                                diễn xuất.
                              </p>
                            )}
                            {draft.audioMode === 'voice' && (
                              <div className="episode-audio">
                                <strong>
                                  {job?.status === 'complete' && audioMatches
                                    ? 'Giọng đọc sẵn sàng'
                                    : job?.status === 'running' || job?.status === 'queued'
                                      ? `Đang tạo giọng: ${job?.cues?.length ?? 0} dòng`
                                      : 'Chưa có giọng đọc hoàn chỉnh'}
                                </strong>
                                {job?.error && <p role="alert">{job.error}</p>}
                                {job && !audioMatches && (
                                  <p>Lời hoặc giọng đã đổi. Hãy tạo bản audio mới cho nội dung hiện tại.</p>
                                )}
                                <button
                                  disabled={
                                    !row.text.trim() ||
                                    !draft.voiceId ||
                                    (job && !audioMatches) ||
                                    ['running', 'queued', 'cancelling'].includes(job?.status)
                                  }
                                  onClick={startAudio}
                                >
                                  {job?.status === 'complete' && audioMatches
                                    ? 'Kiểm tra / dùng lại giọng đọc'
                                    : 'Tạo / tiếp tục giọng đọc cảnh'}
                                </button>
                                {job &&
                                  !['running', 'queued', 'cancelling'].includes(job.status) &&
                                  !audioMatches && (
                                    <button
                                      onClick={() => {
                                        const id = crypto.randomUUID();
                                        patch({
                                          rows: draft.rows.map((r: any) =>
                                            r.id === row.id ? { ...r, id } : r,
                                          ),
                                        });
                                        setSelected(id);
                                        setJob(null);
                                      }}
                                    >
                                      Giữ nội dung · tạo bản audio mới
                                    </button>
                                  )}
                                {job?.cues?.map((cue: any) => (
                                  <audio
                                    key={cue.cueId}
                                    controls
                                    preload="none"
                                    src={cue.publicPath}
                                    aria-label={'Nghe ' + cue.text.slice(0, 30)}
                                  />
                                ))}
                              </div>
                            )}
                            <button
                              className="primary"
                              disabled={
                                !!episodeReadiness(row, draft).length ||
                                (draft.audioMode === 'voice' && (job?.status !== 'complete' || !audioMatches))
                              }
                              onClick={build}
                            >
                              Tạo cảnh vào timeline
                            </button>
                          </>
                        )}
                        <p className="episode-hint">
                          Trong editor: chọn đối tượng để đổi pose hoặc đặt chuyển động. Dùng bộ đã lưu để
                          tiếp nối kiếm và các lớp bối cảnh. Lưu cảnh rồi trở lại “Xây dựng tập”.
                        </p>
                      </>
                    )}
                  </section>
                )}
              </div>
            )}
            {step === 4 && (
              <section>
                <div className="episode-section-heading">
                  <div>
                    <h3>Xem và kiểm tra toàn tập</h3>
                    <p>
                      {project.scenes.length} cảnh trong timeline · {draft.rows.filter(built).length}/
                      {draft.rows.length} cảnh kế hoạch đã dựng · {draft.rows.filter(reviewed).length} cảnh đã
                      kiểm tra ở bản hiện tại
                    </p>
                  </div>
                  <button
                    className="primary"
                    disabled={!project.duration}
                    onClick={() =>
                      operate(async () => {
                        await save();
                        await onFilm();
                      })
                    }
                  >
                    Phát toàn tập trong Studio
                  </button>
                </div>
                {!draft.rows.length && <p>Chưa có cảnh kế hoạch. Quay lại bước Chia cảnh để bắt đầu.</p>}
                <div className="episode-review-list">
                  {draft.rows.map((r: any, i: number) => {
                    const scene = built(r);
                    return (
                      <article key={r.id}>
                        <div>
                          <b>
                            {i + 1}. {r.title}
                          </b>
                          <p>
                            {!scene
                              ? 'Chưa dựng'
                              : reviewed(r)
                                ? 'Đã tự kiểm tra bản hiện tại'
                                : reviews[r.id]
                                  ? 'Cảnh đã thay đổi · cần xem lại'
                                  : 'Cần xem và kiểm tra'}
                          </p>
                        </div>
                        <button
                          onClick={() => {
                            setSelected(r.id);
                            go(scene ? 4 : 3);
                          }}
                          disabled={selected === r.id && step === 4}
                        >
                          Chọn kiểm tra
                        </button>
                        {scene && <button onClick={() => edit(scene)}>Mở xem cảnh</button>}
                      </article>
                    );
                  })}
                </div>
                {row && built(row) && (
                  <div className="episode-review-checks">
                    <h4>Kiểm tra: {row.title}</h4>
                    <EpisodeScenePreview scene={built(row)} />
                    <p>
                      Phát qua hành động và xem điểm nối trước khi đánh dấu. Đây là ghi nhận tự kiểm tra,
                      không thay duyệt chất lượng phim.
                    </p>
                    {[
                      'Tôi đã xem cảnh; hành động và kết quả bám nội dung.',
                      'Tôi đã kiểm tra nhân vật, đạo cụ và điểm nối với cảnh bên cạnh.',
                      'Tôi đã nghe lời đọc (nếu có), xem phụ đề và kiểm tra thời lượng.',
                    ].map((label, i) => (
                      <label className="episode-checkbox" key={label}>
                        <input
                          type="checkbox"
                          checked={checks[i]}
                          onChange={(e) =>
                            setChecks((c) => c.map((v, n) => (n === i ? e.target.checked : v)))
                          }
                        />
                        {label}
                      </label>
                    ))}
                    <button disabled={!checks.every(Boolean)} onClick={review}>
                      Ghi nhận đã kiểm tra cảnh
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
        <footer className="episode-footer">
          <span>{busy ? 'Đang lưu hoặc dựng…' : 'Lưu nháp để tiếp tục trên Studio ở lần sau.'}</span>
          <div>
            {step > 0 && (
              <button disabled={busy || loading || conflict} onClick={() => go(step - 1)}>
                ← Quay lại
              </button>
            )}
            {step < 4 && (
              <button className="primary" disabled={busy || loading || conflict} onClick={() => go(step + 1)}>
                Tiếp tục →
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
