import { validateAskBody } from '../validators/askValidators.js';
import { validateCommentaryQuery } from '../validators/commentaryValidators.js';
import { askMatchQuestion } from '../services/askService.js';
import { getCommentaryPage } from '../services/commentaryFeed.js';

export async function askMatch(req, res) {
  const { question } = validateAskBody(req.body);
  res.status(200).json(await askMatchQuestion({ user: req.user, publicId: req.params.id, question, ai: req.app.locals.ai }));
}

export async function getMatchCommentary(req, res) {
  const query = validateCommentaryQuery(req.query);
  res.status(200).json(await getCommentaryPage(req.params.id, query));
}
