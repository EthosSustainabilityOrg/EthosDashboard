type LegalPlaceholderProps = {
  title: string;
};

/**
 * Stands in for a legal document that has not been written.
 *
 * Do not replace this with drafted policy text unless a qualified person has reviewed
 * it. Every member is 14 to 17, and the platform collects names, emails, guardian
 * emails and signed consent documents. An obvious placeholder is safer than
 * plausible-looking text nobody reviewed.
 */
export function LegalPlaceholder({ title }: LegalPlaceholderProps) {
  return (
    <article>
      <h1 className="text-3xl font-bold text-espresso sm:text-4xl">{title}</h1>

      <section
        aria-label="Content pending review"
        className="mt-8 rounded-xl border-2 border-dashed border-peach bg-peach-light p-5 sm:p-6"
      >
        <p className="text-xs font-bold uppercase tracking-widest text-brown-dark">
          Placeholder: content pending review
        </p>
        <p className="mt-3 leading-7 text-espresso">
          The text of this page has not been published yet. It is being prepared and will
          be reviewed by a qualified person before it appears here.
        </p>
        <p className="mt-3 leading-7 text-espresso">
          Nothing on this page is the {title}. Please do not rely on this page for
          information about how Ethos Sustainability handles your information or what you
          are agreeing to.
        </p>
      </section>
    </article>
  );
}
