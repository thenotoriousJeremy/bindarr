// Added to the app by .github/workflows/ios.yml and android.yml only: opens the demo the way a person
// would, and writes to the log when its pages are there. The app reloads in between.
(function () {
  let pressed = false;
  const timer = setInterval(() => {
    const link = document.querySelector('.login-demo button');
    if (link && !link.disabled && !pressed) {
      pressed = true;
      console.log('app-smoke: sign-in screen');
      link.click();
    }
    if (document.querySelector('.demo-bar') && document.querySelector('main')) {
      clearInterval(timer);
      console.log('app-smoke: demo open');
    }
  }, 500);
})();
