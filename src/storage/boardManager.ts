import type { Engine } from '../engine/Engine'
import type { BoardDoc } from '../engine/types'
import { deleteBoard, getBoard, listBoards, newBoardId, saveBoard, type BoardMeta } from './db'

const CURRENT_KEY = 'airboard.currentBoard'

/** Autosaves the engine document into IndexedDB and owns board lifecycle. */
export class BoardManager {
  private timer = 0
  private boards: BoardMeta[] = []
  onBoardsChange?: () => void

  constructor(private engine: Engine) {}

  async init() {
    this.engine.onDocumentChange = () => this.schedule()
    const last = localStorage.getItem(CURRENT_KEY)
    if (last) {
      const doc = await getBoard(last)
      if (doc) {
        this.engine.loadDocument(doc)
        await this.refresh()
        return
      }
    }
    this.create('Untitled board', false)
  }

  async refresh() {
    this.boards = await listBoards()
    this.onBoardsChange?.()
  }

  get list() {
    return this.boards
  }

  private schedule() {
    this.engine.setSaveStatus('saving')
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.saveNow(), 700)
  }

  async saveNow() {
    window.clearTimeout(this.timer)
    this.engine.setSaveStatus('saving')
    try {
      const doc = this.engine.getDocument()
      doc.thumbnail = this.engine.renderThumbnail()
      await saveBoard(doc, doc.thumbnail)
      localStorage.setItem(CURRENT_KEY, doc.id)
      this.engine.setSaveStatus('saved')
      await this.refresh()
    } catch {
      this.engine.setSaveStatus('error')
    }
  }

  async create(name = 'Untitled board', open = true) {
    if (open) {
      const doc: BoardDoc = {
        version: 1,
        id: newBoardId(),
        name,
        pages: [
          {
            objects: [],
            view: { x: 0, y: 0, scale: 1 },
            background: 'white',
            customBackground: '#ffffff',
          },
        ],
        updatedAt: Date.now(),
        thumbnail: null,
      }
      this.engine.loadDocument(doc)
    }
    await this.saveNow()
    this.engine.onNotify?.(`Board “${name}” created`)
  }

  async open(id: string) {
    const doc = await getBoard(id)
    if (!doc) return
    this.engine.loadDocument(doc)
    localStorage.setItem(CURRENT_KEY, id)
    this.engine.setSaveStatus('saved')
    this.engine.onNotify?.(`Opened “${doc.name}”`)
  }

  async rename(id: string, name: string) {
    const doc = await getBoard(id)
    if (!doc) return
    doc.name = name
    const thumb = doc.thumbnail ?? this.engine.renderThumbnail()
    await saveBoard(doc, thumb)
    if (id === this.engine.boardIdValue) this.engine.setBoardName(name)
    await this.refresh()
  }

  async duplicate(id: string) {
    const doc = await getBoard(id)
    if (!doc) return
    const copy: BoardDoc = {
      ...doc,
      id: newBoardId(),
      name: `${doc.name} copy`,
      pages: doc.pages.map((p) => ({ ...p, objects: p.objects.map((o) => ({ ...o, id: newBoardId() })) })),
      updatedAt: Date.now(),
      thumbnail: null,
    }
    await saveBoard(copy, doc.thumbnail)
    await this.refresh()
    this.engine.onNotify?.('Board duplicated')
  }

  async remove(id: string) {
    if (this.boards.length <= 1) {
      this.engine.onNotify?.('Keep at least one board')
      return
    }
    await deleteBoard(id)
    if (id === this.engine.boardIdValue) {
      const next = (await listBoards())[0]
      if (next) await this.open(next.id)
      else await this.create()
    }
    await this.refresh()
  }

  bindPageLifecycle() {
    const save = () => {
      if (this.engine.getState().saveStatus !== 'saved') void this.saveNow()
    }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', () => document.hidden && save())
  }
}
