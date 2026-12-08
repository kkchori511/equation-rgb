import { useState } from 'react'
import { X } from 'lucide-react'
import pkg from '../../package.json'

export const APP_NAME = '수식 신호등'
export const APP_SUBTITLE = 'Equation RGB'
export const APP_VERSION = `v${pkg.version} 베타`

export function AppSignature() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        className="sig-btn"
        onClick={() => setOpen(true)}
        aria-label="앱 정보 보기"
      >
        <img src="./face.png" alt="제작자 아이콘" className="sig-avatar" />
        <span className="sig-name">{APP_NAME}</span>
        <span className="sig-ver">{APP_VERSION}</span>
      </button>

      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)} role="dialog" aria-modal="true">
          <div className="modal-card sig-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="modal-close"
              onClick={() => setOpen(false)}
              aria-label="닫기"
            >
              <X size={20} />
            </button>

            <div className="sig-modal-avatar-wrap">
              <img src="./face.png" alt="김한량" className="sig-modal-avatar" />
            </div>

            <h2 className="sig-modal-title">
              {APP_NAME} <span className="sig-modal-ver">{APP_VERSION}</span>
            </h2>
            <p className="sig-modal-sub">{APP_SUBTITLE}</p>
            <p className="sig-modal-desc">
              혼자 수식을 풀거나 친구와 대결할 수 있는 수업용 게임입니다.
              <br />
              전자칠판에서 반 대항전과 토너먼트를 실시간으로 중계할 수 있습니다.
            </p>
            <div className="sig-modal-credit">Made by 김한량 디지털 공방</div>
          </div>
        </div>
      )}
    </>
  )
}
