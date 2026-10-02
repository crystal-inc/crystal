import { productQuestions } from '../content/product-questions';

/** Product information stays in the initial HTML, independently of the tour. */
export function ProductQuestions() {
  return (
    <section
      className='product-questions landing-container'
      aria-labelledby='product-questions-heading'
      data-section='questions'
    >
      <h2 id='product-questions-heading'>A closer look at Crystal.</h2>
      <div className='product-questions-grid'>
        {productQuestions.map(({ question, answer }) => (
          <article key={question}>
            <h3>{question}</h3>
            <p>{answer}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
