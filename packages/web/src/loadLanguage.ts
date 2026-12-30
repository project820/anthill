import { loadDictionary } from 'virtual:anthill-dictionaries';
import { startLanguage } from './i18n.ts';

export const loadInitialLanguage = () => startLanguage(loadDictionary);
