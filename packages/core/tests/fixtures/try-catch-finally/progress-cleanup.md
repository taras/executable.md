<File path="review-in-progress.txt">Review is active.</File>
<Try>
  <Elicit as="continuation">Choose how the review should continue. <Form.Input name="choice" label="Choice" required /></Elicit>
  <Catch>Recovery entered.</Catch>
  <Finally>
    <File.Delete path="review-in-progress.txt" />
  </Finally>
</Try>
