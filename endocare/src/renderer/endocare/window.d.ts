import type { EndoCareBridge } from '../../common/endocare/types.ts';

declare global {
  interface Window {
    endocare: EndoCareBridge
  }
}
