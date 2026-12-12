'use client';
import { useEffect } from 'react';
import { installGlobalHandlers } from './reporter';

/** 전역 브라우저 오류 보고기 (루트 레이아웃에 한 번 배치). 화면에는 아무것도 그리지 않는다 */
export function ErrorReporter() {
  useEffect(() => installGlobalHandlers(), []);
  return null;
}
