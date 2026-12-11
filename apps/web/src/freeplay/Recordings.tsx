// Free play's recordings, in a panel of the practice screen's controls: listen back, rename, save
// as a MIDI or WAV file, add to the library to practise, or delete. Everything stays on this device.
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, FileAudio, LibraryBig, ListMusic, Play, Square, Trash2 } from 'lucide-react';
import { fileSafe, renderWav, saveFile } from '../audio/performance-audio';
import { pieceNotes, readScoreFile, saveErrorMessage } from '../library/pending';
import { href } from '../lib/router';
import { addLibraryItem } from '../storage/library';
import { deleteRecording, listRecordings, renameRecording } from '../storage/recordings';
import type { Recording } from '../storage/recordings';
import { Popover } from '../ui/Popover';
import { recordingToMidi } from './midi-file';
import { t } from '../i18n';

export type StoredRecording = Recording & { id: number };

/** m:ss for a length in seconds. */
export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function RecordingsPopover({
  playing,
  onPlay,
}: {
  /** The recording playing back, if any. */
  playing: number | null;
  /** Plays a recording, or stops it when it is the one playing. */
  onPlay: (recording: StoredRecording) => void;
}) {
  const recordings = useLiveQuery(listRecordings, [], undefined);
  const count = recordings?.length ?? 0;
  return (
    <Popover
      label={t('Recordings')}
      icon={<ListMusic />}
      value={count > 0 ? String(count) : undefined}
      align="start"
    >
      <div className="recordings">
        {recordings === undefined ? null : count === 0 ? (
          <p className="muted popover__hint">
            {t('Nothing recorded yet. Press Record, play, then Stop.')}
          </p>
        ) : (
          <ul className="recordings__list">
            {recordings.map((rec) => (
              <RecordingItem
                key={rec.id}
                recording={rec}
                playing={playing === rec.id}
                onPlay={() => onPlay(rec)}
              />
            ))}
          </ul>
        )}
      </div>
    </Popover>
  );
}

function RecordingItem({
  recording,
  playing,
  onPlay,
}: {
  recording: StoredRecording;
  playing: boolean;
  onPlay: () => void;
}) {
  const [title, setTitle] = useState(recording.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => setTitle(recording.title), [recording.title]);

  const name = () => fileSafe(recording.title);
  const midi = () => recordingToMidi(recording.notes, recording.title);

  const saveTitle = () => {
    const next = title.trim();
    if (next && next !== recording.title) void renameRecording(recording.id, next);
    else setTitle(recording.title);
  };

  const downloadWav = async () => {
    setBusy(true);
    setError(null);
    try {
      saveFile(await renderWav(recording.notes), `${name()}.wav`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const addToLibrary = async () => {
    setBusy(true);
    setError(null);
    try {
      const fileName = `${name()}.mid`;
      const pending = await readScoreFile(new File([midi()], fileName, { type: 'audio/midi' }));
      const notes = pieceNotes({ ...pending, title: recording.title });
      setAdded(await addLibraryItem({ ...notes, tags: [t('Free play')], addedAt: Date.now() }));
    } catch (e) {
      setError(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const count = recording.notes.length;
  return (
    <li className="recordings__item">
      <input
        type="text"
        className="recordings__title"
        value={title}
        aria-label={t('Name of the recording')}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span className="muted recordings__meta">
        {clockTime(Math.ceil(recording.duration))} ·{' '}
        {count === 1 ? t('1 note') : t('{n} notes', { n: count })}
      </span>
      <div className="recordings__actions">
        <button
          className={playing ? 'icon-only' : 'icon-only primary'}
          onClick={onPlay}
          title={playing ? t('Stop') : t('Listen')}
          aria-label={playing ? t('Stop') : t('Listen')}
        >
          {playing ? <Square /> : <Play />}
        </button>
        <button
          className="icon-only"
          disabled={busy}
          title={t('MIDI file')}
          aria-label={t('MIDI file')}
          onClick={() => saveFile(new Blob([midi()], { type: 'audio/midi' }), `${name()}.mid`)}
        >
          <Download />
        </button>
        <button
          className="icon-only"
          disabled={busy}
          title={t('WAV file')}
          aria-label={t('WAV file')}
          onClick={() => void downloadWav()}
        >
          <FileAudio />
        </button>
        {added === null ? (
          <button
            className="icon-only"
            disabled={busy}
            title={t('Add to my library')}
            aria-label={t('Add to my library')}
            onClick={() => void addToLibrary()}
          >
            <LibraryBig />
          </button>
        ) : (
          <a
            className="button quiet"
            href={href({ name: 'practice', source: 'library', id: String(added) })}
          >
            {t('Practise')}
          </a>
        )}
        <button
          className="icon-only danger quiet"
          title={t('Delete')}
          aria-label={t('Delete')}
          onClick={() => {
            if (confirm(t('Delete “{title}” from this device?', { title: recording.title }))) {
              void deleteRecording(recording.id);
            }
          }}
        >
          <Trash2 />
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </li>
  );
}
