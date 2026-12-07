import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  errorMessage: string | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { errorMessage: null }

  static getDerivedStateFromError(error: Error): State {
    return { errorMessage: error.message || '알 수 없는 오류가 발생했습니다.' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Equation RGB render error:', error, info)
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div style={{ padding: 32, maxWidth: 520, margin: '48px auto', textAlign: 'center' }}>
          <h2>화면을 불러오는 중 문제가 발생했습니다</h2>
          <p style={{ color: '#64748b', marginBottom: 20 }}>{this.state.errorMessage}</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => window.location.reload()}
          >
            새로고침하기
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
