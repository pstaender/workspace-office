// The AutoLayouts' names (the Layouts panel's, sd's STR_AUTOLAYOUT_*), translated.
import { AutoLayout } from '@lo/include/xmloff/autolayout.ts';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import * as S from '@lo/sd/inc/strings.ts';

/** sd/source/ui/sidebar/LayoutMenu.cxx's snp_aLayouts: the layouts offered, and their names. */
const NAMES: ReadonlyMap<AutoLayout, string> = new Map<AutoLayout, string>([
  [AutoLayout.AUTOLAYOUT_NONE, S.STR_AUTOLAYOUT_NONE],
  [AutoLayout.AUTOLAYOUT_TITLE, S.STR_AUTOLAYOUT_TITLE],
  [AutoLayout.AUTOLAYOUT_TITLE_CONTENT, S.STR_AUTOLAYOUT_CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_2CONTENT, S.STR_AUTOLAYOUT_2CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_ONLY, S.STR_AUTOLAYOUT_ONLY_TITLE],
  [AutoLayout.AUTOLAYOUT_ONLY_TEXT, S.STR_AUTOLAYOUT_ONLY_TEXT],
  [AutoLayout.AUTOLAYOUT_TITLE_CONTENT_2CONTENT, S.STR_AUTOLAYOUT_CONTENT_2CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_2CONTENT_CONTENT, S.STR_AUTOLAYOUT_2CONTENT_CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_2CONTENT_OVER_CONTENT, S.STR_AUTOLAYOUT_2CONTENT_OVER_CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_CONTENT_OVER_CONTENT, S.STR_AUTOLAYOUT_CONTENT_OVER_CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_4CONTENT, S.STR_AUTOLAYOUT_4CONTENT],
  [AutoLayout.AUTOLAYOUT_TITLE_6CONTENT, S.STR_AUTOLAYOUT_6CONTENT],
  [AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT_OVER_VCONTENT, S.STR_AL_VERT_TITLE_TEXT_CHART],
  [AutoLayout.AUTOLAYOUT_VTITLE_VCONTENT, S.STR_AL_VERT_TITLE_VERT_OUTLINE],
  [AutoLayout.AUTOLAYOUT_TITLE_VCONTENT, S.STR_AL_TITLE_VERT_OUTLINE],
  [AutoLayout.AUTOLAYOUT_TITLE_2VTEXT, S.STR_AL_TITLE_VERT_OUTLINE_CLIPART],
]);

export function autoLayoutName(e: AutoLayout): string {
  const s = NAMES.get(e);
  return s ? SdResId(s) : '';
}
