export function classifyUsernameEvidence(methods = []) {
  const fragment = methods.find((item) => item.method === "fragment_public_page");

  // A verified Fragment auction is its own state, even if the public Telegram
  // page still resolves to a profile during the auction.
  if (fragment?.status === "listed") {
    return {
      status: "fragment",
      error_code: null,
      fragment_url: fragment.url,
    };
  }

  if (methods.some((item) => item.status === "found")) {
    return { status: "occupied", error_code: null };
  }

  const pageNegative = methods.some((item) =>
    item.method === "telegram_public_page" && item.status === "not_found"
  );
  const searchNegative = methods.some((item) =>
    item.method === "public_search_index" && item.status === "not_found"
  );
  const fragmentInconclusive = methods.some((item) =>
    item.method === "fragment_public_page" &&
    (item.status === "not_found" || item.status === "inconclusive")
  );

  if (pageNegative && searchNegative && fragmentInconclusive) {
    return {
      status: "suspected_free",
      error_code: null,
      availability_guaranteed: false,
      note: "Публичная страница Telegram, Fragment и поисковый индекс не обнаружили объект. Это только предположение; публичные методы не подтверждают право зарегистрировать личный username.",
    };
  }

  if (methods.some((item) =>
    item.status === "unavailable" || item.status === "rate_limited"
  )) {
    return {
      status: "unavailable",
      error_code: "PUBLIC_SOURCE_UNAVAILABLE",
    };
  }

  return {
    status: "inconclusive",
    error_code: "INSUFFICIENT_PUBLIC_EVIDENCE",
  };
}
