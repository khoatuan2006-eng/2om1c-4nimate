import { taskLayerIds } from '../authoring/task-layer-bindings.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player, PlayerRef } from '@remotion/player';
import { Composition, installCompositionProject } from './ProjectComposition';
import { projectApi } from './ProjectPanels';
import { storyboardRows } from '../../../projects/src/production/storyboard-model.mjs';
import { useModal } from '../useModal';
import './styles/storyboard.css';
const noop = () => {};
export function Storyboard({ open, projectId, initialScene, initialFrame = 0, onClose, onEdit }: any) {
  const modal = useModal(open),
    player = useRef<PlayerRef>(null);
  const [project, setProject] = useState<any>(null),
    [selected, setSelected] = useState(''),
    [taskId, setTaskId] = useState(''),
    [filter, setFilter] = useState('all'),
    [query, setQuery] = useState(''),
    [draft, setDraft] = useState<any>({}),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [changed, setChanged] = useState(false);
  const rows = useMemo(() => (project ? storyboardRows(project) : []), [project]),
    row = rows.find((r: any) => r.id === selected),
    task = row?.tasks.find((t: any) => t.id === taskId) ?? row?.tasks[0];
  const props = useMemo(
    () => (row ? { scene: row.sceneId, document: row.document, register: noop, unregister: noop } : null),
    [row],
  );
  const load = async () => {
    const p = await projectApi('/' + projectId);
    installCompositionProject(p);
    setProject(p);
    return p;
  };
  useEffect(() => {
    if (!open) return;
    let live = true;
    setProject(null);
    setError('');
    setMessage('');
    setDirty(false);
    setChanged(false);
    setBusy(true);
    projectApi('/' + projectId)
      .then((p) => {
        if (!live) return;
        installCompositionProject(p);
        setProject(p);
        const rows = storyboardRows(p),
          first =
            rows.find(
              (r: any) => r.sceneId === initialScene && initialFrame >= r.from && initialFrame < r.to,
            ) ?? rows[0];
        setSelected(first?.id ?? '');
        setTaskId(first?.tasks.find((t: any) => initialFrame >= t.from && initialFrame < t.to)?.id ?? '');
      })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
      player.current?.pause();
    };
  }, [open, projectId]);
  useEffect(() => {
    const value = row?.document.storyboard?.tasks?.[task?.id] ?? {};
    setDraft({
      intent: value.intent ?? '',
      narrationDraft: value.narrationDraft ?? '',
      resourceRequest: value.resourceRequest ?? '',
      notes: value.notes ?? '',
      status: value.status ?? 'todo',
    });
    setDirty(false);
  }, [selected, task?.id, project]);
  useEffect(() => {
    if (open && row) player.current?.seekTo(task?.from ?? row.from);
  }, [open, selected, task?.id, row?.document.revision]);
  if (!open) return null;
  const change = (field: string, value: string) => {
    setDraft((d: any) => ({ ...d, [field]: value }));
    setDirty(true);
    setMessage('');
  };
  const canLeave = () => {
    if (dirty) {
      setError('Có thay đổi chưa lưu. Lưu hoặc bỏ thay đổi trước khi chuyển.');
      return false;
    }
    player.current?.pause();
    return true;
  };
  const select = (r: any) => {
    if (!canLeave()) return;
    setSelected(r.id);
    setTaskId('');
    setError('');
  };
  const save = async () => {
    if (!row || !task) return;
    player.current?.pause();
    setBusy(true);
    setError('');
    try {
      await projectApi(
        '/' + projectId + '/scenes/' + row.sceneId + '/storyboard',
        { revision: row.document.revision, taskId: task.id, changes: draft },
        'PATCH',
      );
      setChanged(true);
      await load();
      setMessage('Đã lưu kế hoạch cảnh. Hình và audio hiện tại được giữ nguyên.');
    } catch (e: any) {
      setError(
        e.message +
          (e.status === 409
            ? ' Bản nháp đang giữ trên màn hình; sao chép nội dung trước khi đọc lại bản mới.'
            : ''),
      );
    } finally {
      setBusy(false);
    }
  };
  const visible = rows.filter((r: any) => {
    const text = [r.sceneTitle, r.label, ...r.tasks.map((t: any) => t.source.quote)].join(' ').toLowerCase();
    return (
      text.includes(query.toLowerCase()) &&
      (filter === 'all' ||
        r.tasks.some(
          (t: any) =>
            r.document.storyboard?.tasks?.[t.id]?.status === 'needs-resource' ||
            r.document.storyboard?.tasks?.[t.id]?.resourceRequest?.trim() ||
            t.gaps?.length,
        ))
    );
  });
  return (
    <div
      className="create-overlay"
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (dirty && !busy && !row?.locked) save();
          return;
        }
        if (e.key === 'Escape' && !busy && canLeave()) onClose(changed);
      }}
    >
      <div
        className="storyboard-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Storyboard dự án"
        ref={modal}
      >
        <header>
          <div>
            <small>STORYBOARD · {project?.title ?? 'Đang mở'}</small>
            <h2>Từ lời kể đến cảnh phim</h2>
          </div>
          <button disabled={busy} onClick={() => canLeave() && onClose(changed)}>
            Đóng storyboard
          </button>
        </header>
        {error && (
          <p role="alert" className="storage-warning">
            {error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        <div className="storyboard-tools">
          <input
            aria-label="Tìm cảnh trong storyboard"
            placeholder="Tìm lời kể hoặc cảnh…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Lọc storyboard" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Tất cả cảnh</option>
            <option value="gaps">Có ghi chú / cần tài nguyên</option>
          </select>
          <span>
            {rows.length} shot · {rows.reduce((n: number, r: any) => n + r.tasks.length, 0)} việc
          </span>
        </div>
        <div className="storyboard-body">
          <nav className="storyboard-cards" aria-label="Các cảnh trong storyboard">
            {visible.map((r: any) => {
              const asset = Object.values(r.document.layers).find(
                (l: any) => l.asset?.type === 'backgrounds' && l.asset.from <= r.from && l.asset.to > r.from,
              ) as any;
              return (
                <button
                  key={r.id}
                  className={r.id === selected ? 'selected' : ''}
                  onClick={() => select(r)}
                  disabled={busy}
                >
                  {asset && <img src={'/' + asset.asset.parts[0].src} alt="" loading="lazy" />}
                  <strong>
                    {r.sceneTitle} · shot {r.index + 1}
                  </strong>
                  <small>
                    {(r.from / 30).toFixed(1)}–{(r.to / 30).toFixed(1)}s {r.locked ? '· Đã khóa' : ''}
                  </small>
                  <p>
                    {r.tasks.map((t: any) => t.source.quote).join(' ') ||
                      r.cues.map((c: any) => c.text).join(' ') ||
                      r.label}
                  </p>
                  <span>
                    {r.tasks.length} việc · {r.tasks.filter((t: any) => t.gaps?.length).length} việc có ghi
                    chú tài nguyên
                  </span>
                </button>
              );
            })}
            {!busy && !visible.length && <p>Không có cảnh phù hợp.</p>}
          </nav>
          <section className="storyboard-detail" aria-label="Chi tiết cảnh storyboard">
            {row && (
              <>
                <h3>{row.label}</h3>
                <p className="hint">
                  Preview dùng bản dựng đã lưu. Ảnh nhỏ bên trái chỉ là tài nguyên nền tham khảo.
                </p>
                {props && (
                  <Player
                    numberOfSharedAudioTags={16}
                    ref={player}
                    component={Composition as any}
                    inputProps={props}
                    compositionWidth={1920}
                    compositionHeight={1080}
                    durationInFrames={row.source.duration}
                    fps={30}
                    controls
                    style={{ width: '100%' }}
                  />
                )}
                <div className="storyboard-actions">
                  <button
                    disabled={busy || dirty}
                    onClick={() => {
                      player.current?.pause();
                      onEdit(row.sceneId, task?.from ?? row.from, false);
                    }}
                  >
                    Mở trong editor
                  </button>
                  <button
                    disabled={busy || dirty || row.locked}
                    onClick={() => {
                      player.current?.pause();
                      onEdit(row.sceneId, task?.from ?? row.from, true);
                    }}
                  >
                    Mở kho tài nguyên
                  </button>
                </div>
                {row.tasks.length ? (
                  <>
                    <label>
                      Việc cần diễn
                      <select
                        aria-label="Chọn việc trong storyboard"
                        value={task?.id ?? ''}
                        onChange={(e) => {
                          if (canLeave()) setTaskId(e.target.value);
                        }}
                      >
                        {row.tasks.map((t: any) => (
                          <option key={t.id} value={t.id}>
                            {t.id} · {t.action}
                          </option>
                        ))}
                      </select>
                    </label>
                    <blockquote>{task?.source.quote}</blockquote>
                    <p>
                      <strong>Lời đọc đang dùng:</strong>{' '}
                      {row.source.subtitleCues?.find((c: any) => c.from === task?.from)?.text ??
                        row.cues.find((c: any) => c.cueId === task?.cueId)?.text}
                    </p>
                    <p>
                      {task?.actor}: {task?.before} → {task?.after}
                    </p>
                    <p>
                      Cue {task?.cueId} · {(task?.from / 30).toFixed(2)}–{(task?.to / 30).toFixed(2)}s
                    </p>
                    <details>
                      <summary>Tài nguyên và tiêu chí cần thấy</summary>
                      <p>{task?.visibleRequirements.join('; ')}</p>
                      {(task ? taskLayerIds(task, row.document) : []).map((id: string) => (
                        <p key={id}>
                          {row.document.layers[id]?.asset?.name ?? id}{' '}
                          <button
                            disabled={busy || dirty || row.locked}
                            onClick={() => {
                              player.current?.pause();
                              onEdit(row.sceneId, task.from, true, id);
                            }}
                          >
                            Thay tài nguyên này
                          </button>
                        </p>
                      ))}
                      {task?.gaps.map((g: any, i: number) => (
                        <p key={i}>
                          Thiếu: {g.missing} → {g.solution} ({g.status})
                        </p>
                      ))}
                    </details>
                    <fieldset disabled={busy || row.locked}>
                      <label>
                        Cách diễn đề xuất
                        <textarea
                          aria-label="Cách diễn đề xuất"
                          maxLength={4000}
                          value={draft.intent ?? ''}
                          onChange={(e) => change('intent', e.target.value)}
                          placeholder={task?.action}
                        />
                      </label>
                      <label>
                        Lời đọc đề xuất · chưa tạo lại audio
                        <textarea
                          aria-label="Lời đọc đề xuất"
                          maxLength={4000}
                          value={draft.narrationDraft ?? ''}
                          onChange={(e) => change('narrationDraft', e.target.value)}
                          placeholder="Để trống để giữ lời đọc hiện tại"
                        />
                      </label>
                      {draft.narrationDraft && (
                        <p role="note">
                          Lời đề xuất chưa được phát trong preview. Cần tạo và kiểm tra audio mới trước khi áp
                          dụng.
                        </p>
                      )}
                      <label>
                        Tài nguyên còn cần
                        <input
                          aria-label="Tài nguyên còn cần"
                          maxLength={4000}
                          value={draft.resourceRequest ?? ''}
                          onChange={(e) => change('resourceRequest', e.target.value)}
                        />
                      </label>
                      <label>
                        Ghi chú
                        <textarea
                          aria-label="Ghi chú storyboard"
                          maxLength={4000}
                          value={draft.notes ?? ''}
                          onChange={(e) => change('notes', e.target.value)}
                        />
                      </label>
                      <label>
                        Trạng thái kế hoạch
                        <select
                          aria-label="Trạng thái kế hoạch"
                          value={draft.status ?? 'todo'}
                          onChange={(e) => change('status', e.target.value)}
                        >
                          <option value="todo">Cần dựng / kiểm tra</option>
                          <option value="needs-resource">Cần tài nguyên</option>
                          <option value="ready-for-preview">Sẵn sàng xem thử · chưa duyệt</option>
                        </select>
                      </label>
                    </fieldset>
                    <div className="storyboard-actions">
                      <button className="primary" disabled={busy || !dirty || row.locked} onClick={save}>
                        Lưu kế hoạch cảnh
                      </button>
                      <button
                        disabled={busy || !dirty}
                        onClick={() => {
                          setDraft(row.document.storyboard?.tasks?.[task.id] ?? {});
                          setDirty(false);
                          setError('');
                        }}
                      >
                        Bỏ thay đổi chưa lưu
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (canLeave()) {
                            setBusy(true);
                            load()
                              .catch((e) => setError(e.message))
                              .finally(() => setBusy(false));
                          }
                        }}
                      >
                        Đọc lại bản đã lưu
                      </button>
                    </div>
                  </>
                ) : (
                  <p>
                    Cảnh cũ chưa có task nguồn. Bạn vẫn có thể mở trong editor; storyboard không tự bịa phân
                    rã hoặc lời kể.
                  </p>
                )}
              </>
            )}
            {!row && <p>{busy ? 'Đang đọc dự án đã lưu…' : 'Chọn một cảnh bên trái.'}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
