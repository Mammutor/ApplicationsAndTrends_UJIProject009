/** /submit/ — the public submission form page. */
import './submit-page.css';
import { mountSubmitForm } from '../../features/submit-form';
import { ROUTES } from '../../lib/brand';
import { html, qs, render } from '../../lib/dom';
import { icon } from '../../lib/icons';
import { initPage } from '../../ui';

const { main } = initPage({ active: 'submit', header: 'marketing', footer: true });

render(
  main,
  html`
    <div class="sb-section sb-section--tight sb-section--pattern sp-hero">
      <div class="sb-container sb-container--narrow">
        <p class="sb-eyebrow">Be part of our solution</p>
        <h1 class="sb-display-3">Add your place to the <em>Baghdad</em> map</h1>
        <p class="sb-lead">Run a hotel, café, restaurant or know a place every visitor should see? Tell us about it in five short steps. A manager reviews every proposal before it goes live, so only accurate, welcoming places reach travellers.</p>
        <ul class="sp-perks" role="list">
          <li>${icon('clock', { size: 18 })}Takes about 3 minutes</li>
          <li>${icon('lock', { size: 18 })}Your contact details stay private</li>
          <li>${icon('device-floppy', { size: 18 })}Draft saved automatically</li>
        </ul>
      </div>
    </div>
    <div class="sb-section sb-section--flush-top">
      <div class="sb-container sb-container--narrow">
        <div class="sb-card sb-card--raised sp-card"><div class="sb-card__body" id="submit-form"></div></div>
        <p class="sb-text-sm sb-text-muted sb-text-center sb-mt-4">Looking for a place that is already on the map? <a href="${ROUTES.map}">Explore the map</a>.</p>
      </div>
    </div>`,
);

mountSubmitForm(qs('#submit-form'), {
  variant: 'page',
  onSubmitted: () => {
    document.title = 'Thank you — Salam Baghdad';
  },
});
