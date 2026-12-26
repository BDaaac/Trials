import type { ReactNode } from 'react';
import type { LineKind } from '../../shared/view.ts';
import { CheckIcon, FlashIcon, FlaskIcon, GavelIcon, PeopleIcon, QuestionIcon, RunIcon, ScaleIcon, DocIcon, WarnIcon } from '../kit/index.ts';

/** Один значок на вид записи: в реплике, протоколе и на шкале он одинаков. */
export const KIND_ICON: Record<LineKind, ReactNode> = {
  info: <PeopleIcon />, claim: <WarnIcon />, objection: <FlashIcon />, doubt: <QuestionIcon />, support: <CheckIcon />, maintain: <WarnIcon />, concession: <ScaleIcon />,
  note: <FlaskIcon />, test: <FlaskIcon />, step: <RunIcon />, verdict: <GavelIcon />, patch: <DocIcon />, problem: <WarnIcon />,
};
