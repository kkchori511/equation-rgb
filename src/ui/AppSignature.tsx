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
              클래식 9칸 수식 신호등과 2022 개정 고등학교 수학 7과목 추리 게임,
              <br />
              실시간 반별 대항전·토너먼트·중계 화면까지 한 번에 즐기는 수업용 웹앱입니다.
            </p>
            <div className="sig-modal-credit">Made by 김한량 디지털 공방</div>
          </div>
        </div>
      )}
    </>
  )
}
