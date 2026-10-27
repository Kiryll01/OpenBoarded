export interface LoadDiagnostic {
  severity: 'error' | 'warning'
  file: string
  line?: number
  col?: number
  message: string
  suggestion?: string
}
