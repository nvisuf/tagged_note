export const UNDO_HISTORY_LIMIT = 50

export interface UndoableCommand {
  label: string
  undo: () => Promise<void>
  redo: () => Promise<void>
}

export class UndoManager {
  private undoStack: UndoableCommand[] = []
  private redoStack: UndoableCommand[] = []
  private listeners = new Set<() => void>()

  constructor(private readonly maxSteps = UNDO_HISTORY_LIMIT) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of this.listeners) {
      listener()
    }
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  getUndoCount(): number {
    return this.undoStack.length
  }

  getRedoCount(): number {
    return this.redoStack.length
  }

  peekUndoLabel(): string | null {
    return this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].label : null
  }

  peekRedoLabel(): string | null {
    return this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1].label : null
  }

  push(command: UndoableCommand): void {
    this.undoStack.push(command)
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.splice(0, this.undoStack.length - this.maxSteps)
    }
    this.redoStack = []
    this.notify()
  }

  async undo(): Promise<string | null> {
    const cmd = this.undoStack.pop()
    if (!cmd) return null
    try {
      await cmd.undo()
      this.redoStack.push(cmd)
      if (this.redoStack.length > this.maxSteps) {
        this.redoStack.splice(0, this.redoStack.length - this.maxSteps)
      }
      this.notify()
      return cmd.label
    } catch (err) {
      this.undoStack.push(cmd)
      this.notify()
      throw err
    }
  }

  async redo(): Promise<string | null> {
    const cmd = this.redoStack.pop()
    if (!cmd) return null
    try {
      await cmd.redo()
      this.undoStack.push(cmd)
      if (this.undoStack.length > this.maxSteps) {
        this.undoStack.splice(0, this.undoStack.length - this.maxSteps)
      }
      this.notify()
      return cmd.label
    } catch (err) {
      this.redoStack.push(cmd)
      this.notify()
      throw err
    }
  }

  clear(): void {
    this.undoStack = []
    this.redoStack = []
    this.notify()
  }
}
