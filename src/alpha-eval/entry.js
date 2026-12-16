import './layout.css';
import { createModes } from './modes.js';
import { mountQuiz } from './quiz.js';
import { mountEvaluation } from './content.js';

const modes = createModes();
const root = mountQuiz(modes);
mountEvaluation(root, modes, __requestAlphaD1);
