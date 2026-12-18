import { useModal } from '../useModal';
import { ExportOwnerRequest } from './ExportOwnerRequest';
import { exportFreshness, validExportProvenance } from '../export/export-provenance.mjs';
import React, { useEffect, useState, useRef } from 'react';
import { requestExport } from '../export/export-api.mjs';
import {
  pendingExport,
  reserveExport,
  acknowledgeExport,
  clearPendingExport,
} from '../export/export-submission.mjs';
import { EditSession } from '../../../projects/src/storage/edit-session.mjs';
const labels: any = {
  preparing: 'Đang sao chép tài nguyên',
  queued: 'Đang chuẩn bị',
  bundling: 'Chuẩn bị hình ảnh và audio',
  rendering: 'Đang xuất video',
  checking: 'Kiểm tra file video',
  complete: 'Video đã sẵn sàng',
  failed: 'Chưa xuất được video',
  cancelled: 'Đã hủy xuất',
  cancelling: 'Đang hủy…',
};
export function ExportDialog({ open, onClose, project, onBeforeExport }: any) {
  const modal = useModal(open);
  const [job, setJob] = useState<any>(null),
    [jobs, setJobs] = useState<any[]>([]),
    [scale, setScale] = useState(1),
    [error, setError] = useState(''),
    [errorCode, setErrorCode] = useState(''),
    [starting, setStarting] = useState(false);
  const scope = useRef(new EditSession());
  scope.current.select(open ? project?.id : null);
  const [loading, setLoading] = useState(true),
    [reload, setReload] = useState(0),
    [pending, setPending] = useState<any>(null);
  const submitting = useRef(false);
  const api = (id?: string, action?: string, body?: any) =>
    requestExport({ projectId: project.id, id, action, body });
  useEffect(
    () => () => {
      scope.current.select(null);
    },
    [],
  );
  useEffect(() => {
    if (!open || !project) return;
    let live = true;
    const current = scope.current.capture();
    setLoading(true);
    setError('');
    setErrorCode('');
    setJob(null);
    setJobs([]);
    setStarting(false);
    const load = async () => {
      try {
        const request = pendingExport(window.sessionStorage, project.id);
        const data = await requestExport({ projectId: project.id });
        if (!live || !current()) return;
        const receipt = request ? data.find((item: any) => item.requestId === request.requestId) : null;
        if (receipt) {
          acknowledgeExport(window.sessionStorage, request, receipt);
          setPending(null);
        } else setPending(request);
        setJobs(data);
        const selected = receipt ?? data[0] ?? null;
        setJob(selected);
        if (selected) setScale(selected.scale);
        setLoading(false);
      } catch (e: any) {
        if (live && current()) {
          setError(e.message);
          setErrorCode(e.code || '');
        }
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [open, project?.id, reload]);
  useEffect(() => {
    if (
      !open ||
      !job ||
      job.projectId !== project?.id ||
      ['complete', 'failed', 'cancelled'].includes(job.status)
    )
      return;
    let live = true,
      timer: any;
    const current = scope.current.capture();
    const poll = async () => {
      try {
        const next = await requestExport({ projectId: project.id, id: job.id });
        if (!live || !current()) return;
        setJob(next);
        setError('');
        setErrorCode('');
        if (!['complete', 'failed', 'cancelled'].includes(next.status)) timer = setTimeout(poll, 1500);
      } catch (e: any) {
        if (live && current()) {
          setError(e.message);
          setErrorCode(e.code || '');
          timer = setTimeout(poll, 4000);
        }
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, project?.id, job?.id, job?.status]);
  const active = job && !['complete', 'failed', 'cancelled'].includes(job.status);
  const busy = loading || starting || active;
  const previous = jobs.filter((j) => j.status === 'complete' && j.id !== job?.id);
  const freshness = job ? exportFreshness(job.provenance, project) : null;
  if (!open || !project) return null;
  return (
    <div
      className="create-overlay"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="projects-dialog export-dialog"
        ref={modal}
        role="dialog"
        aria-modal="true"
        aria-label="Xuất video"
      >
        <div className="projects-heading">
          <div>
            <small>VIDEO TỪ BẢN DỰNG HIỆN TẠI</small>
            <h2>Xuất bản xem thử</h2>
          </div>
          <button aria-label="Đóng xuất video" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="export-content">
          <p>
            <strong>{project.title}</strong>
            <br />
            {project.scenes.length} scene · {(project.duration / 30).toFixed(2)} giây · 30 fps
          </p>
          <p className="hint">
            Chỉnh sửa được lưu trước khi xuất. Video sử dụng cùng hình ảnh, keyframe, thứ tự scene và audio
            như preview. Bạn có thể tiếp tục dựng trong lúc chờ.
          </p>
          <label className="export-resolution">
            Độ phân giải
            <select
              aria-label="Độ phân giải xuất"
              disabled={!!busy || !!pending}
              value={pending?.scale ?? scale}
              onChange={(e) => setScale(Number(e.target.value))}
            >
              <option value={1}>1080p · 1920 × 1080</option>
              <option value={0.5}>540p · 960 × 540 · xem nhanh</option>
            </select>
          </label>
          {job && (
            <div className="export-job">
              <p role="status">
                {freshness === 'current'
                  ? 'Nguồn xuất khớp với phiên bản đang lưu.'
                  : freshness === 'older'
                    ? 'Bản dựng đã thay đổi từ lần xuất này. Xuất bản mới để cập nhật video.'
                    : 'Bản xuất trước chưa có thông tin phiên bản nguồn.'}
              </p>
              {validExportProvenance(job.provenance) && (
                <details>
                  <summary>Phiên bản nguồn của video</summary>
                  <p>
                    {job.provenance.title} · dự án bản {job.provenance.projectRevision ?? 'chưa xác định'} ·{' '}
                    {job.provenance.frames} frame
                  </p>
                  <p>
                    {job.provenance.scenes
                      .map((s: any) => s.id + ' · bản ' + (s.revision ?? 'chưa xác định'))
                      .join('; ')}
                  </p>
                </details>
              )}
              <div role="status">
                <strong>
                  {job.errorCode === 'WORKER_IDENTITY_UNKNOWN'
                    ? 'Chưa xác minh được phiên xuất'
                    : labels[job.status] || job.status}
                </strong>
                <span>{job.progress}%</span>
              </div>
              <progress max={100} value={job.progress} />
              {active && (
                <p>
                  {job.errorCode === 'WORKER_IDENTITY_UNKNOWN'
                    ? 'Bản dựng được giữ nguyên. Chưa thể xuất thêm cho đến khi xác minh phiên trước đã dừng.'
                    : 'Bạn có thể đóng cửa sổ này; tiến trình vẫn tiếp tục.'}
                </p>
              )}
              {job.status === 'complete' && (
                <>
                  <video controls preload="metadata" src={job.fileUrl} />
                  <a className="primary export-download" href={job.fileUrl} download="video-xem-thu.mp4">
                    ↓ Tải MP4
                  </a>
                </>
              )}
              {job.error && (
                <details open={job.errorCode === 'WORKER_IDENTITY_UNKNOWN'}>
                  <summary>Chi tiết lỗi</summary>
                  <p>{job.error}</p>
                </details>
              )}
              {active && !starting && (
                <button
                  onClick={async () => {
                    const current = scope.current.capture();
                    try {
                      const next = await api(job.id, 'cancel', {});
                      if (current()) setJob(next);
                    } catch (e: any) {
                      if (current()) setError(e.message);
                    }
                  }}
                >
                  Hủy xuất
                </button>
              )}
            </div>
          )}
          {pending && !loading && (
            <p role="status">
              {starting
                ? 'Đang gửi yêu cầu xuất video…'
                : 'Yêu cầu trước chưa được xác nhận. Bấm "Kiểm tra yêu cầu trước" để tiếp tục hoặc "Đặt lại yêu cầu" để đổi độ phân giải.'}
            </p>
          )}
          {pending &&
            !starting &&
            (errorCode === 'EXPORT_AUTHORIZATION_REQUIRED' || errorCode === 'PRODUCTION_GATE_REQUIRED') && (
              <ExportOwnerRequest
                key={pending.requestId}
                projectId={project.id}
                request={pending}
                onPrepared={() => {
                  setError('');
                  setErrorCode('');
                }}
              />
            )}
          {loading && !error && <p role="status">Đang đọc các phiên xuất…</p>}
          {error && (
            <p role="alert" className="create-error">
              {error}
            </p>
          )}
          {loading && error && (
            <button onClick={() => setReload((v) => v + 1)}>Đọc lại trạng thái xuất</button>
          )}
          {previous.length > 0 && (
            <details className="export-previous">
              <summary>Các bản đã xuất</summary>
              {previous.map((j) => (
                <a key={j.id} href={j.fileUrl} target="_blank" rel="noreferrer">
                  {new Date(j.createdAt).toLocaleString('vi-VN')} · {j.scale === 1 ? '1080p' : '540p'}
                </a>
              ))}
            </details>
          )}
        </div>
        <div className="export-actions">
          <button onClick={onClose}>Đóng</button>
          {pending && !starting && !loading && (
            <button
              type="button"
              onClick={() => {
                clearPendingExport(window.sessionStorage, project.id);
                setPending(null);
                setError('');
                setErrorCode('');
              }}
            >
              Đặt lại yêu cầu
            </button>
          )}
          <button
            className="primary"
            disabled={!!busy || !project.duration}
            onClick={async () => {
              if (submitting.current) return;
              submitting.current = true;
              const current = scope.current.capture();
              setStarting(true);
              setError('');
              setErrorCode('');
              try {
                const existing = pendingExport(window.sessionStorage, project.id);
                if (!existing) await onBeforeExport();
                if (!current()) return;
                const request = reserveExport(window.sessionStorage, project.id, scale, crypto.randomUUID());
                setPending(request);
                const next = await requestExport({
                  projectId: project.id,
                  body: { ...request, browserDirect: true },
                  headers: { 'X-Studio-Export-Source': 'browser-ui' },
                });
                acknowledgeExport(window.sessionStorage, request, next);
                if (current()) {
                  setPending(null);
                  setJob(next);
                  setJobs((previous) => [next, ...previous.filter((item) => item.id !== next.id)]);
                }
              } catch (e: any) {
                if (current()) {
                  setError(e.message);
                  setErrorCode(e.code || '');
                }
              } finally {
                submitting.current = false;
                if (current()) setStarting(false);
              }
            }}
          >
            {starting
              ? 'Đang gửi yêu cầu…'
              : pending
                ? 'Kiểm tra yêu cầu trước'
                : job?.status === 'complete'
                  ? 'Xuất bản mới'
                  : 'Xuất MP4'}
          </button>
        </div>
      </div>
    </div>
  );
}
